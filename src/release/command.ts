import { LedgerError } from '../ledger/index.ts';
import { applyPull, desired } from '../project/index.ts';
import { releaseConfig } from './config.ts';
import { GitHubReleaseAdapter } from './github.ts';
import {
  buildManifest,
  changelog,
  ledgerState,
  readManifest,
  versionPattern,
  writeManifest,
} from './manifest.ts';
import type {
  FinalizeResult,
  PrepareResult,
  ReleaseAdapter,
  ReleaseConfig,
  ReleaseDeps,
  ReleasePull,
} from './types.ts';

export { releaseConfig } from './config.ts';
export { GitHubReleaseAdapter } from './github.ts';
export { buildManifest, manifestPath, readManifest } from './manifest.ts';
export type * from './types.ts';

const usage = 'usage: factory release prepare vX.Y.Z | factory release finalize vX.Y.Z';

function refuse(problems: string[]): never {
  throw new LedgerError(problems.join('\n'));
}

function adapterFor(config: ReleaseConfig, deps: ReleaseDeps): ReleaseAdapter {
  return deps.adapter ?? new GitHubReleaseAdapter(config.github, deps.token);
}

function check(pull: ReleasePull, config: ReleaseConfig): string[] {
  const repository = `${config.github.owner}/${config.github.repo}`.toLowerCase();
  const problems: string[] = [];
  if (pull.base !== 'main') problems.push(`PR #${pull.number} targets ${pull.base}, not main`);
  if (
    pull.headRepository.toLowerCase() !== repository ||
    pull.baseRepository.toLowerCase() !== repository
  )
    problems.push(`PR #${pull.number} is not within ${repository}`);
  return problems;
}

async function missingLinks(
  adapter: ReleaseAdapter,
  pull: ReleasePull,
  issues: number[],
): Promise<string[]> {
  const linked = new Set(await adapter.developmentIssues(pull.number));
  return issues
    .filter((issue) => !linked.has(issue))
    .map(
      (issue) =>
        `missing Development link: issue #${issue} is not linked to PR #${pull.number}; link it in the PR Development field`,
    );
}

function unique<T>(matches: T[], what: string): T {
  if (matches.length !== 1 || matches[0] === undefined)
    throw new LedgerError(`${matches.length > 1 ? 'ambiguous' : 'missing'} ${what}`);
  return matches[0];
}

/** Creates or reuses the release PR, records its manifest and reconciles its metadata. */
export async function prepareRelease(
  root: string,
  version: string,
  deps: ReleaseDeps = {},
): Promise<PrepareResult> {
  if (!versionPattern.test(version)) throw new LedgerError(usage, 2);
  const config = releaseConfig(root);
  const adapter = adapterFor(config, deps);
  await adapter.verifyIdentity();
  const head = await adapter.branchHead('develop');
  if (!head) throw new LedgerError('develop branch not found');
  const manifest = buildManifest(root, version, head, config.issues, deps.specState ?? ledgerState);
  const title = `Release ${version}`;
  const pulls = await adapter.releasePulls();
  if (pulls.some((p) => p.title === title && p.merged))
    throw new LedgerError(
      `${version} is already released in PR #${pulls.find((p) => p.merged)?.number}`,
    );
  const open = pulls.filter((p) => p.state === 'open' && p.base === 'main');
  const other = open.filter((p) => p.title !== title);
  if (other.length)
    throw new LedgerError(
      `another release PR is open: ${other.map((p) => `#${p.number}`).join(', ')}`,
    );
  const body = changelog(manifest);
  const file = writeManifest(root, manifest);
  let created = false;
  let pull = open.length ? unique(open, `open release PR for ${version}`) : undefined;
  if (!pull) {
    pull = await adapter.createPull(title, body);
    created = true;
  }
  const problems = check(pull, config);
  if (problems.length) refuse(problems);
  if (pull.headSha !== head)
    throw new LedgerError(`PR #${pull.number} head ${pull.headSha} differs from develop ${head}`);
  if (!created && pull.body !== body) await adapter.setPullText(pull.number, { title, body });

  const milestones = await adapter.milestones();
  const milestone = unique(
    milestones.filter(
      ({ title: name }) =>
        name === config.milestone ||
        (/^M\d+$/.test(config.milestone) &&
          /^M\d+(?=$|[\s:–—-])/.exec(name)?.[0] === config.milestone),
    ),
    `GitHub milestone "${config.milestone}"`,
  ).number;
  const project = await adapter.project();
  await applyPull(
    adapter,
    project,
    pull,
    config.owner,
    milestone,
    ['release', config.priority],
    desired(project, { sprint: config.sprint }, config.status, 'infra'),
  );
  const missing = await missingLinks(adapter, pull, manifest.issues);
  if (missing.length) refuse(missing);
  return { version, pull: pull.number, created, manifest: file, digest: manifest.digest };
}

/** Tags the verified merge commit and records the version on the manifest's spec issues. */
export async function finalizeRelease(
  root: string,
  version: string,
  deps: ReleaseDeps = {},
): Promise<FinalizeResult> {
  if (!versionPattern.test(version)) throw new LedgerError(usage, 2);
  const config = releaseConfig(root);
  const adapter = adapterFor(config, deps);
  await adapter.verifyIdentity();
  const stored = readManifest(root, version);
  const title = `Release ${version}`;
  const pull = unique(
    (await adapter.releasePulls()).filter(
      (p) => p.title === title && (p.state === 'open' || p.merged),
    ),
    `release PR "${title}"`,
  );
  const problems = check(pull, config);
  if (pull.state === 'open')
    problems.push(`PR #${pull.number} is still open; the owner must merge it`);
  if (pull.headSha !== stored.head)
    problems.push(
      `stale manifest: PR head ${pull.headSha} differs from manifest head ${stored.head}`,
    );
  else {
    const fresh = buildManifest(
      root,
      version,
      pull.headSha,
      config.issues,
      deps.specState ?? ledgerState,
    );
    if (fresh.digest !== stored.digest || JSON.stringify(fresh) !== JSON.stringify(stored))
      problems.push('stale manifest: batch no longer matches verified ledger and history');
  }
  const verdicts = new Map<string, { state: string; commit: string }>();
  for (const review of await adapter.reviews(pull.number))
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state))
      verdicts.set(review.login.toLowerCase(), review);
  const owner = verdicts.get(config.owner.toLowerCase());
  if (owner?.state !== 'APPROVED' || owner.commit !== pull.headSha)
    problems.push(`owner ${config.owner} has not approved the exact head ${pull.headSha}`);
  if (pull.state !== 'open') {
    if (!pull.merged || !pull.mergeSha) problems.push(`PR #${pull.number} is not merged`);
    if (pull.mergedBy?.toLowerCase() !== config.owner.toLowerCase())
      problems.push(`PR #${pull.number} was not merged by owner ${config.owner}`);
  }
  problems.push(...(await missingLinks(adapter, pull, stored.issues)));
  const sha = pull.mergeSha;
  if (problems.length || !sha) refuse(problems);

  const specIssues = [...new Set(stored.specs.map(({ issue }) => issue))].sort((a, b) => a - b);
  const labeled = new Set(await adapter.issuesLabeled(version));
  const foreign = [...labeled].filter((issue) => !specIssues.includes(issue));
  if (foreign.length)
    refuse(foreign.map((issue) => `issue #${issue} carries ${version} but is not in the manifest`));
  const existing = await adapter.tag(version);
  if (existing !== null && existing !== sha)
    throw new LedgerError(
      `tag ${version} already exists at ${existing}, not ${sha}; it is never moved`,
    );
  if (existing === null) await adapter.createTag(version, sha);
  const added: number[] = [];
  for (const issue of specIssues) {
    if (labeled.has(issue)) continue;
    await adapter.addLabel(issue, version);
    added.push(issue);
  }
  return { version, pull: pull.number, tag: sha, tagCreated: existing === null, labeled: added };
}

/** CLI entry: `release prepare|finalize vX.Y.Z`. Refusals throw LedgerError (exit 1). */
export async function releaseCommand(
  root: string,
  args: string[],
  deps: ReleaseDeps = {},
): Promise<PrepareResult | FinalizeResult> {
  const [sub, version] = args;
  if (args.length !== 2 || !version || (sub !== 'prepare' && sub !== 'finalize'))
    throw new LedgerError(usage, 2);
  return sub === 'prepare'
    ? prepareRelease(root, version, deps)
    : finalizeRelease(root, version, deps);
}
