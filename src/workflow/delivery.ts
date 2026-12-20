import { join } from 'node:path';
import { parse } from 'yaml';
import type { SchemaSet } from '../contracts/index.ts';
import {
  type DeliveryTransport,
  GitHubDelivery,
  matchPullRequest,
  mergeSpec,
  publishSpec,
} from '../github/index.ts';
import { checkConfig, isBranch } from '../github/policy.ts';
import { clean, head } from '../ledger/git.ts';
import { LedgerError, transition } from '../ledger/index.ts';
import { checkResultIndependence } from '../models/index.ts';
import { requireApprovedScope, snapshot } from './index.ts';
import { armed, git, read, readSpec } from './repository.ts';

function configured(root: string) {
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
  const { owner, repo, appId } = configured(root);

  const spec = readSpec(root, schemas, id);
  const { events, tip, last } = snapshot(root, id);
  requireApprovedScope(events, spec.digest);
  const branch = git(root, ['branch', '--show-current']).trim();
  if (!isBranch(branch) || !branch.startsWith(`spec/${id.slice(5)}-`)) {
    throw new LedgerError('Check out the approved spec branch before delivery');
  }
  const sha = head(root);
  clean(root, `docs/ledger/${id}.jsonl`);
  const validated = events.findLast((event) => event.gate === 'gate:full');
  const implementation = events.findLast(
    (event) => event.from === 'implementing' && event.to === 'validating',
  );
  if (
    validated?.to !== 'reviewing' ||
    validated.role !== 'validator' ||
    validated.verdict !== 'VALIDATED' ||
    validated.exit_code !== 0 ||
    validated.sha !== sha ||
    !implementation ||
    checkResultIndependence(implementation, validated).length > 0 ||
    last.sha !== sha
  ) {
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
    checkResultIndependence(implementation, approved).length > 0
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
  return { data: { spec: id, ...delivery }, exitCode: 0 };
}

/**
 * Reopens an approved spec after required CI failed on its approved SHA: verifies the open pull
 * request, its approved head, the independent review and a single trusted failed `gate` run with a
 * successful `commits` run, then records one factory-owned `awaiting_merge` to `blocked` (test)
 * event. Any refusal happens before the ledger is written.
 */
export async function reopenAfterCi(
  root: string,
  schemas: SchemaSet,
  id: string,
  transport?: DeliveryTransport,
  token = process.env.GITHUB_APP_TOKEN,
) {
  const { owner, repo, appId } = configured(root);
  const spec = readSpec(root, schemas, id);
  const { events, tip, last } = snapshot(root, id);
  requireApprovedScope(events, spec.digest);
  const branch = git(root, ['branch', '--show-current']).trim();
  if (!isBranch(branch) || !branch.startsWith(`spec/${id.slice(5)}-`))
    throw new LedgerError('Check out the approved spec branch before recovery');
  const sha = head(root);
  clean(root, `docs/ledger/${id}.jsonl`);
  const validated = events.findLast((event) => event.gate === 'gate:full');
  const implementation = events.findLast(
    (event) => event.from === 'implementing' && event.to === 'validating',
  );
  const pr = last.pr;
  if (
    last.to !== 'awaiting_merge' ||
    last.role !== 'pr-reviewer' ||
    last.verdict !== 'APPROVED' ||
    last.sha !== sha ||
    !pr ||
    validated?.sha !== sha ||
    !implementation ||
    checkResultIndependence(implementation, last).length > 0
  )
    throw new LedgerError('CI recovery refused: no approved review of the current head');
  const target = { owner, repo, appId, branch, sha, issue: spec.issue, armed: true };
  const adapter = transport ?? new GitHubDelivery(root, target, token);
  const refuse = (message: string): never => {
    throw new LedgerError(`CI recovery refused: ${message}`);
  };
  try {
    await adapter.verifyIdentity(target);
    const verify = async () => {
      const open = await adapter.findPullRequests(branch);
      const current = await adapter.pullRequest(pr);
      matchPullRequest(target, current, true);
      if (
        open.length !== 1 ||
        open[0]?.number !== pr ||
        current.number !== pr ||
        current.state !== 'open' ||
        current.merged ||
        (await adapter.branchHead(branch)) !== sha
      )
        refuse('the pull request or its branch is not the approved one');
      return current;
    };
    const checks = await adapter.requiredChecks(await verify());
    for (const [name, conclusion] of [
      ['gate', 'failure'],
      ['commits', 'success'],
    ] as const) {
      const found = checks.filter((check) => check.name === name);
      const check = found[0];
      if (
        found.length !== 1 ||
        !check?.trusted ||
        check.headSha !== sha ||
        check.conclusion !== conclusion
      )
        refuse(`check ${name} is not a single trusted ${conclusion} for the approved head`);
    }
    await verify();
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    throw new LedgerError(`CI recovery refused: ${(error as Error).message}`);
  }
  transition(
    root,
    { spec: id, issue: spec.issue, prev: tip, to: 'blocked', failure: 'test', reopen: { pr, sha } },
    (digest, history) => requireApprovedScope(history, digest),
  );
}
