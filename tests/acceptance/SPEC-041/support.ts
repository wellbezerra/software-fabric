import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
// `loadSchemas` and `driveCommand` are the entry points the earlier drive suites (SPEC-018) use.
import { loadSchemas } from '../../../src/contracts/index.ts';
import { driveCommand } from '../../../src/drive/index.ts';
// Reused harness (SPEC-029, built on SPEC-018): isolated repositories, signed approval, fake sessions.
import { type Behaviour, git } from '../SPEC-018/support.ts';
import {
  type Fixture,
  fakeLaunchers,
  ledgerBytes,
  openFixture,
  type Packet,
  SPEC,
  TOKEN,
  worktreeOf,
} from '../SPEC-029/support.ts';

export { git } from '../SPEC-018/support.ts';
export {
  cleanup,
  commitFiles,
  type Fixture,
  ledgerBytes,
  MODELS_YAML,
  type Packet,
  SPEC,
  worktreeOf,
} from '../SPEC-029/support.ts';

export { expect };

/** The pull request number the fake GitHub assigns on the first publish. */
export const PR_NUMBER = 42;
const OWNER_REPO = 'factory-owner/factory-repo';
/** The acceptance path of the fixture spec: the only path a test recovery validator may write. */
export const ACCEPTANCE = `tests/acceptance/${SPEC}/`;

/** One required check, in the shape of the existing delivery checks (name, headSha, trusted, conclusion). */
export interface Check {
  name: string;
  headSha: string;
  trusted: boolean;
  conclusion: string | null;
  status?: string;
}

function check(
  name: string,
  headSha: string,
  conclusion: string | null,
  extra: Partial<Check> = {},
): Check {
  return {
    name,
    headSha,
    trusted: true,
    conclusion,
    status: conclusion === null ? 'in_progress' : 'completed',
    ...extra,
  };
}

/** A completed trusted gate failure and a successful commits check for `sha`. */
export function failedGate(sha: string): Check[] {
  return [check('gate', sha, 'failure'), check('commits', sha, 'success')];
}

/** Named check sets for each unsafe condition of AC2, all bound to `sha`. */
export function unsafeChecks(sha: string): Record<string, Check[]> {
  return {
    missing: [check('commits', sha, 'success')],
    pending: [check('gate', sha, null), check('commits', sha, 'success')],
    ambiguous: [
      check('gate', sha, 'failure'),
      check('gate', sha, 'success'),
      check('commits', sha, 'success'),
    ],
    untrusted: [
      check('gate', sha, 'failure', { trusted: false }),
      check('commits', sha, 'success'),
    ],
    cancelled: [check('gate', sha, 'cancelled'), check('commits', sha, 'success')],
    successful: [check('gate', sha, 'success'), check('commits', sha, 'success')],
    'failed commits': [check('gate', sha, 'failure'), check('commits', sha, 'failure')],
  };
}

interface Pull {
  number: number;
  headRef: string;
  headSha: string;
  body: string;
  state: 'open' | 'closed';
  merged: boolean;
  mergeSha: string | null;
}

/**
 * A stateful in-memory DeliveryTransport (the SPEC-018 shape) whose required checks are set per SHA.
 * A SHA with no explicit checks gets `defaultConclusion` for its gate and success for commits.
 * Every call is logged by method name; `merges` records each merge.
 */
export function fakeGitHub() {
  const heads = new Map<string, string>();
  const pulls: Pull[] = [];
  const checks = new Map<string, Check[]>();
  const log: string[] = [];
  const merges: { number: number; sha: string }[] = [];
  const state = { defaultConclusion: 'success' as string | null, nextNumber: PR_NUMBER };
  const view = (pull: Pull) => ({
    number: pull.number,
    headRepository: OWNER_REPO,
    baseRepository: OWNER_REPO,
    headRef: pull.headRef,
    baseRef: 'develop',
    headSha: pull.headSha,
    body: pull.body,
    state: pull.state,
    merged: pull.merged,
    mergeSha: pull.mergeSha,
  });
  const find = (number: number): Pull => {
    const pull = pulls.find((p) => p.number === number);
    if (!pull) throw new Error(`acceptance fixture: no pull request ${number}`);
    return pull;
  };
  const open = (branch: string, headSha: string, body: string): Pull => {
    const pull: Pull = {
      number: state.nextNumber++,
      headRef: branch,
      headSha,
      body,
      state: 'open',
      merged: false,
      mergeSha: null,
    };
    pulls.push(pull);
    return pull;
  };
  const methods: Record<string, (...args: never[]) => Promise<unknown>> = {
    async verifyIdentity() {},
    async branchHead(branch: string) {
      return heads.get(branch) ?? null;
    },
    async push(branch: string, sha: string) {
      heads.set(branch, sha);
      for (const pull of pulls)
        if (pull.headRef === branch && pull.state === 'open') pull.headSha = sha;
    },
    async findPullRequests(branch: string) {
      return pulls.filter((p) => p.headRef === branch && p.state === 'open').map(view);
    },
    async createPullRequest(branch: string, body: string) {
      const headSha = heads.get(branch);
      if (!headSha) throw new Error(`acceptance fixture: branch ${branch} was not pushed`);
      return view(open(branch, headSha, body));
    },
    async pullRequest(number: number) {
      return view(find(number));
    },
    async requiredChecks(pr: { headSha: string }) {
      const set = checks.get(pr.headSha);
      if (set) return set.map((c) => ({ ...c }));
      return [
        check('gate', pr.headSha, state.defaultConclusion),
        check('commits', pr.headSha, 'success'),
      ];
    },
    async postMergeGate() {},
    async merge(number: number, sha: string) {
      const pull = find(number);
      if (pull.headSha !== sha) throw new Error('acceptance fixture: merge sha is not the head');
      pull.state = 'closed';
      pull.merged = true;
      pull.mergeSha = sha;
      merges.push({ number, sha });
    },
    async verifyMerge(pr: { number: number }) {
      const pull = find(pr.number);
      return pull.merged && pull.mergeSha !== null;
    },
  };
  const transport = new Proxy(methods, {
    get(target, name) {
      if (typeof name !== 'string' || !(name in target)) return undefined;
      return async (...args: never[]) => {
        log.push(name);
        return target[name]?.(...args);
      };
    },
  });
  return {
    transport,
    log,
    merges,
    pulls,
    state,
    setChecks(sha: string, list: Check[]) {
      checks.set(sha, list);
    },
    clearChecks(sha: string) {
      checks.delete(sha);
    },
    /** The open pull request of the spec branch, if any. */
    openPull(): Pull | undefined {
      return pulls.find((p) => p.state === 'open');
    },
    /** Closes the open pull request and opens another one for the same branch and head. */
    replacePull(): Pull {
      const current = pulls.find((p) => p.state === 'open');
      if (!current) throw new Error('acceptance fixture: no open pull request');
      current.state = 'closed';
      return open(current.headRef, current.headSha, current.body);
    },
    /** Moves the branch and its open pull request to `sha` on the fake remote. */
    moveHead(sha: string) {
      for (const pull of pulls) {
        if (pull.state !== 'open') continue;
        pull.headSha = sha;
        heads.set(pull.headRef, sha);
      }
    },
  };
}

export type FakeGitHub = ReturnType<typeof fakeGitHub>;

/** Mutating transport methods: none may run when a recovery is refused. */
export const WRITES = ['push', 'createPullRequest', 'merge', 'postMergeGate'];

/** The newest packet of the spec checkout (.factory/packets/<id>/<tip>.json). */
export async function newestPacket(wt: string): Promise<Packet | undefined> {
  const base = join(wt, '.factory/packets', SPEC);
  const names = await readdir(base).catch(() => [] as string[]);
  let best: { path: string; mtime: bigint } | undefined;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const path = join(base, name);
    const info = await stat(path, { bigint: true });
    if (!best || info.mtimeNs >= best.mtime) best = { path, mtime: info.mtimeNs };
  }
  if (!best) return undefined;
  return JSON.parse(await readFile(best.path, 'utf8')) as Packet;
}

export interface Launch {
  role: string;
  packet: Packet | undefined;
  /** The worktree ledger as it stood when the session was launched. */
  ledger: string;
}

/**
 * Fake sessions (the SPEC-018 launcher) with a record of each launch: its packet and the ledger at
 * launch time. `before` runs ahead of the session, for example to commit a file or to crash.
 */
export function sessions(
  fx: Fixture,
  behaviour: Partial<Record<string, Behaviour>> = {},
  before?: (role: string, packet: Packet | undefined) => Promise<void>,
) {
  const inner = fakeLaunchers(fx, behaviour);
  const launches: Launch[] = [];
  const wt = worktreeOf(fx);
  const launcher = async (spec: unknown) => {
    const packet = await newestPacket(wt);
    const role = packet?.role ?? 'unknown';
    launches.push({ role, packet, ledger: (await ledgerBytes(wt)).toString('utf8') });
    if (before) await before(role, packet);
    return inner.launcher(spec);
  };
  return { calls: inner.calls, launches, launcher };
}

export interface DriveRun {
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string | undefined;
  steps: { step: string; state_before: string; state_after: string; exit_code: number }[];
}

export interface DriveOptions {
  launcher: (spec: unknown) => Promise<unknown>;
  transport: unknown;
  /** Project sync; defaults to a counter that succeeds. */
  sync?: () => Promise<number>;
  maxSteps?: number;
}

/** Runs `driveCommand` in-process with injected launcher, transport and sync. */
export async function drive(fx: Fixture, args: string[], deps: DriveOptions): Promise<DriveRun> {
  const out: string[] = [];
  const err: string[] = [];
  const options: Record<string, unknown> = {
    env: fx.env,
    token: TOKEN,
    sync: deps.sync ?? (async () => 0),
    launcher: deps.launcher,
    transport: deps.transport,
    stdout: (text: string) => out.push(text),
    stderr: (text: string) => err.push(text),
  };
  if (deps.maxSteps !== undefined) options.maxSteps = deps.maxSteps;
  let exitCode: number;
  let error: string | undefined;
  try {
    const outcome = await driveCommand(
      fx.dir,
      loadSchemas(join(fx.dir, 'schemas')),
      args,
      options as never,
    );
    exitCode = outcome.exitCode;
  } catch (failure) {
    const usage = failure as { exitCode?: unknown; message?: string };
    exitCode = typeof usage.exitCode === 'number' ? usage.exitCode : 1;
    error = usage.message ?? String(failure);
  }
  const stdout = out.join('').trim();
  const steps = stdout
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line));
  return { exitCode, stdout, stderr: err.join('').trim(), error, steps };
}

/** A Project sync stub that counts its calls. */
export function countingSync() {
  const counter = { calls: 0 };
  const sync = async () => {
    counter.calls += 1;
    return 0;
  };
  return { counter, sync };
}

export interface AwaitingMerge {
  fx: Fixture;
  github: FakeGitHub;
  /** The approved HEAD: the SHA the PR reviewer approved and the failed gate ran on. */
  approvedSha: string;
  /** Worktree ledger bytes after round one, in awaiting_merge. */
  prefix: Buffer;
}

/**
 * Round one through drive: implementer, validator, publish and PR approval on the claude rail. The
 * required gate of the approved SHA fails, so the spec stays in awaiting_merge with PR #42 open.
 */
export async function awaitingMerge(
  options: { budget?: string; models?: string } = {},
): Promise<AwaitingMerge> {
  const fx = await openFixture(options);
  const github = fakeGitHub();
  github.state.defaultConclusion = 'failure';
  const first = sessions(fx);
  const run = await drive(fx, [SPEC], { launcher: first.launcher, transport: github.transport });
  expect(first.calls.map((c) => c.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);
  expect(github.merges).toHaveLength(0);
  expect(run.exitCode).not.toBe(0);
  const wt = worktreeOf(fx);
  const approvedSha = await git(wt, 'rev-parse', 'HEAD');
  const pull = github.openPull();
  expect(pull?.number).toBe(PR_NUMBER);
  expect(pull?.headSha).toBe(approvedSha);
  github.setChecks(approvedSha, failedGate(approvedSha));
  github.state.defaultConclusion = 'success';
  const ledger = await readLedger(wt);
  expect(ledger.at(-1)?.to).toBe('awaiting_merge');
  return { fx, github, approvedSha, prefix: await ledgerBytes(wt) };
}

export async function readLedger(root: string) {
  const text = (await ledgerBytes(root)).toString('utf8').trim();
  return text === ''
    ? []
    : text.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The awaiting_merge → blocked test transitions of a ledger. */
export function testBlocks(list: Record<string, unknown>[]) {
  return list.filter(
    (e) => e.from === 'awaiting_merge' && e.to === 'blocked' && e.failure === 'test',
  );
}

/** True when `value` appears anywhere in `node` (as a number, a string or inside a string). */
export function mentions(node: unknown, value: string | number): boolean {
  if (node === value) return true;
  if (typeof node === 'number') return String(node) === String(value);
  if (typeof node === 'string') {
    if (typeof value === 'number') return new RegExp(`(^|\\D)${value}(\\D|$)`).test(node);
    return node.includes(value);
  }
  if (Array.isArray(node)) return node.some((item) => mentions(item, value));
  if (node && typeof node === 'object') return Object.values(node).some((v) => mentions(v, value));
  return false;
}

/** Number of `full` gate runs logged in the main checkout and the spec worktree. */
export async function fullGateRuns(fx: Fixture): Promise<number> {
  let count = 0;
  for (const root of [fx.dir, worktreeOf(fx)]) {
    const text = await readFile(join(root, '.factory/gates.log'), 'utf8').catch(() => '');
    count += text.split('\n').filter((line) => line.trim() === 'full').length;
  }
  return count;
}

/** Recovery on another rail: the earlier validator model (claude-haiku-5-5) may not run again. */
export const RECOVER = [SPEC, '--recover', 'test', '--rail', 'validator=openai'];
