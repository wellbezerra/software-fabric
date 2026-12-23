import { join } from 'node:path';
import { parse } from 'yaml';
import type { SchemaSet } from '../contracts/index.ts';
import { type DeliveryTransport, GitHubDelivery, mergeSpec, publishSpec } from '../github/index.ts';
import { checkConfig, isBranch } from '../github/policy.ts';
import { clean, head } from '../ledger/git.ts';
import { LedgerError, transition } from '../ledger/index.ts';
import { checkResultIndependence } from '../models/index.ts';
import { requireApprovedScope, snapshot, updateImplementers } from './index.ts';
import { armed, git, read, readSpec } from './repository.ts';

/** The configured repository, checked against the origin remote of `root`. */
export function deliveryConfig(root: string) {
  if (!armed(root)) throw new LedgerError('Factory is disarmed');
  let config: { owner?: unknown; repo?: unknown; appId?: unknown } | undefined;
  try {
    config = parse(read(join(root, 'factory.yaml')))?.github;
  } catch {
    throw new LedgerError('Cannot load GitHub configuration from factory.yaml');
  }
  const owner: unknown = config?.owner;
  const repo: unknown = config?.repo;
  const appId: unknown = config?.appId;
  if (typeof owner !== 'string' || typeof repo !== 'string' || typeof appId !== 'number') {
    throw new LedgerError('Configure github.owner, github.repo and github.appId');
  }
  checkConfig({ owner, repo, appId });
  const allowedOrigins = [
    `https://github.com/${owner}/${repo}`,
    `git@github.com:${owner}/${repo}`,
    `ssh://git@github.com/${owner}/${repo}`,
  ].map((origin) => origin.toLowerCase());
  const origin = git(root, ['remote', 'get-url', 'origin'])
    .trim()
    .replace(/\.git$/, '');
  if (!allowedOrigins.includes(origin.toLowerCase()))
    throw new LedgerError('Origin differs from configured GitHub repository');
  return { owner, repo, appId };
}

type Events = ReturnType<typeof snapshot>['events'];

/**
 * True when the last full gate proves the head: a validator's VALIDATED run, or a green update
 * (a READY update implementer whose merge passed gate:full) on top of an earlier validated head.
 */
function headIsValidated(events: Events, sha: string, implementation: Events[number] | undefined) {
  const validated = events.findLast((event) => event.gate === 'gate:full');
  if (!implementation || validated?.to !== 'reviewing' || validated.sha !== sha) return false;
  const independent = (event: Events[number]) =>
    updateImplementers(events, implementation).every(
      (implementer) => checkResultIndependence(implementer, event).length === 0,
    );
  if (validated.update === undefined)
    return (
      validated.role === 'validator' &&
      validated.verdict === 'VALIDATED' &&
      validated.exit_code === 0 &&
      independent(validated)
    );
  // The update evidence stands on the last validator run before it, on an earlier head.
  const earlier = events.findLast(
    (event) => event.gate === 'gate:full' && event.update === undefined && event.to === 'reviewing',
  );
  return (
    validated.role === 'implementer' &&
    validated.verdict === 'READY' &&
    validated.exit_code === 0 &&
    earlier?.role === 'validator' &&
    earlier.verdict === 'VALIDATED' &&
    earlier.exit_code === 0 &&
    independent(earlier)
  );
}

export async function deliveryCommand(
  root: string,
  schemas: SchemaSet,
  command: 'publish' | 'merge',
  args: string[],
  transport?: DeliveryTransport,
  token = process.env.GITHUB_APP_TOKEN,
) {
  const [id] = args;
  if (args.length !== 1 || !id || !/^SPEC-\d{3}$/.test(id)) {
    throw new LedgerError(`usage: factory ${command} SPEC-NNN`, 2);
  }
  const { owner, repo, appId } = deliveryConfig(root);

  const spec = readSpec(root, schemas, id);
  const { events, tip, last } = snapshot(root, id);
  requireApprovedScope(events, spec.digest);
  const branch = git(root, ['branch', '--show-current']).trim();
  if (!isBranch(branch) || !branch.startsWith(`spec/${id.slice(5)}-`)) {
    throw new LedgerError('Check out the approved spec branch before delivery');
  }
  const sha = head(root);
  clean(root, `docs/ledger/${id}.jsonl`);
  const implementation = events.findLast(
    (event) => event.from === 'implementing' && event.to === 'validating',
  );
  if (!headIsValidated(events, sha, implementation) || last.sha !== sha) {
    throw new LedgerError(
      'Current spec head requires verified independent validation and a green full gate',
    );
  }
  const target = { owner, repo, appId, branch, sha, issue: spec.issue, armed: true };
  const adapter = transport ?? new GitHubDelivery(root, target, token);
  if (command === 'publish') {
    if (last.to !== 'reviewing' && last.to !== 'awaiting_merge') {
      throw new LedgerError('Publication requires a spec ready for PR review or merge');
    }
    const pr = await publishSpec(target, adapter);
    return { data: { spec: id, pr: pr.number, sha }, exitCode: 0 };
  }
  const approved = last.to === 'merged' ? events.at(-2) : last;
  if (
    approved?.to !== 'awaiting_merge' ||
    approved.role !== 'pr-reviewer' ||
    approved.verdict !== 'APPROVED' ||
    approved.sha !== sha ||
    !approved.pr ||
    !implementation ||
    updateImplementers(events, implementation).some(
      (implementer) => checkResultIndependence(implementer, approved).length > 0,
    )
  ) {
    throw new LedgerError(
      'Merge requires independent APPROVED review bound to the PR number and head',
    );
  }
  if (last.to === 'merged' && !last.merge_sha)
    throw new LedgerError('Ledger lacks remote merge evidence');
  const delivery = await mergeSpec(
    {
      ...target,
      pr: approved.pr,
      evidence: { headSha: sha, validated: true, approved: true, fullGate: true },
      ...(last.merge_sha ? { expectedMergeSha: last.merge_sha } : {}),
    },
    adapter,
  );
  if (last.to !== 'merged') {
    try {
      transition(
        root,
        { spec: id, issue: spec.issue, prev: tip, to: 'merged', internal: true, delivery },
        (digest, history) => requireApprovedScope(history, digest),
      );
    } catch (error) {
      const current = snapshot(root, id).last;
      if (
        current.to !== 'merged' ||
        current.pr !== delivery.pr ||
        current.sha !== sha ||
        current.merge_sha !== delivery.mergeSha
      )
        throw error;
    }
  }
  // The merge and ledger stand even when the issue cannot be closed; only report it.
  if (adapter.closeIssue) {
    let cause = '';
    const closed = await adapter.closeIssue(spec.issue).catch((error: unknown) => {
      cause = `: ${error instanceof Error ? error.message : String(error)}`;
      return false;
    });
    if (!closed) throw new LedgerError(`Merged, but issue #${spec.issue} is still open${cause}`);
  }
  return { data: { spec: id, ...delivery }, exitCode: 0 };
}
