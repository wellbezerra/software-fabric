import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
// Reused harness (SPEC-046 -> SPEC-033 -> SPEC-029 -> SPEC-018): isolated repositories, signed
// approval, gates that follow GATE_EXIT, an in-memory GitHub transport and an in-process drive.
import { DRAFT, PR_NUMBER } from '../SPEC-018/support.ts';
import {
  BRANCH,
  cliAt,
  drive,
  events,
  type Fixture,
  git,
  LEDGER,
  type LedgerEvent,
  ledgerBytes,
  openFixture,
  recordingTransport,
  SPEC,
  worktreeOf,
} from '../SPEC-046/support.ts';

export * from '../SPEC-046/support.ts';
export { DRAFT, PR_NUMBER };

/** The Expected file both the spec branch and develop change in a conflict. */
export const CONFLICT_FILE = 'src/placeholder.txt';
/** A file only develop adds; git's automatic merge carries it into the update. */
export const DEVELOP_ONLY = 'develop-only.txt';
/** The acceptance file the fake validator commits. */
export const ACCEPTANCE_FILE = `tests/acceptance/${SPEC}/fixture.test.ts`;
/** A Conventional Commits merge message for an update delivery. */
export const MERGE_MESSAGE = `chore(${SPEC}): merge develop into the spec branch`;

export interface Packet {
  [key: string]: unknown;
  role: string;
  rail: string;
  model: string;
  base_sha: string;
  writes: string[];
  reads: string[];
  result_path: string;
  update?: { develop_sha: string; files: string[] };
  recover?: string;
}

/** One launch the fake launcher saw: the packet it read and every string of the launch spec. */
export interface Session {
  role: string;
  rail: string;
  model: string;
  packet: Packet;
  text: string;
}

/** What an implementer session does; returns result fields that override the READY default. */
export type ImplementerAct = (
  wt: string,
  packet: Packet,
) => Promise<Record<string, unknown> | undefined>;

export interface Plan {
  /** Verdicts of successive validator sessions; VALIDATED once the list runs out. */
  verdicts?: Array<'VALIDATED' | 'REJECTED'>;
  /** Replaces the implementer of an update packet (default: a correct merge, READY). */
  update?: ImplementerAct;
}

export async function head(root: string): Promise<string> {
  return git(root, 'rev-parse', 'HEAD');
}

/** The newest packet in the spec checkout (`.factory/packets/SPEC-NNN/*.json`). */
async function newestPacket(wt: string): Promise<Packet | undefined> {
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

/** Every string inside the launch spec, so the prompt can be searched without knowing its shape. */
function strings(value: unknown, depth = 0): string[] {
  if (depth > 8 || value === null || value === undefined) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((item) => strings(item, depth + 1));
  if (typeof value === 'object')
    return Object.values(value as Record<string, unknown>).flatMap((item) =>
      strings(item, depth + 1),
    );
  return [];
}

async function criteriaIds(wt: string): Promise<string[]> {
  const text = await readFile(join(wt, DRAFT), 'utf8');
  return [...text.matchAll(/^### (AC\d+):/gm)].map((match) => match[1] as string);
}

export async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
}

/**
 * Starts merging `develop` into the checkout and resolves the conflicting files. With
 * `commit: false` the merge is left in progress (conflicts unresolved).
 */
export async function mergeDevelop(
  wt: string,
  develop: string,
  options: {
    resolve?: Record<string, string>;
    before?: (wt: string) => Promise<void>;
    message?: string;
    commit?: boolean;
  } = {},
): Promise<void> {
  try {
    await git(wt, 'merge', '--no-ff', '--no-commit', develop);
  } catch {
    // A conflicting merge exits 1 and leaves the conflict to resolve.
  }
  if (options.commit === false) return;
  const resolve = options.resolve ?? { [CONFLICT_FILE]: 'resolved by the update\n' };
  await writeFiles(wt, resolve);
  await git(wt, 'add', ...Object.keys(resolve));
  if (options.before) await options.before(wt);
  await git(wt, 'commit', '-qm', options.message ?? MERGE_MESSAGE);
}

export const readyBody = (files: string[]): Record<string, unknown> => ({
  status: 'READY',
  files,
  gates: [{ name: 'gate:fast', status: 'pass' }],
  deviations: [],
});

export const blockedBody: Record<string, unknown> = {
  status: 'BLOCKED',
  files: [],
  gates: [],
  deviations: [],
  notes: 'The conflict needs a wider fix than the update files.',
};

/** The default update implementer: merge D, resolve the files, commit, READY. */
export const correctUpdate: ImplementerAct = async (wt, packet) => {
  const update = packet.update as { develop_sha: string; files: string[] };
  const resolve = Object.fromEntries(update.files.map((file) => [file, `resolved ${file}\n`]));
  await mergeDevelop(wt, update.develop_sha, { resolve });
  return readyBody(update.files);
};

let launchSerial = 0;

/**
 * Fake sessions for drive. Each launch reads the newest packet in the spec checkout, does the
 * role's work there and writes its result.v1. A plain implementer changes the conflict file; an
 * update implementer runs `plan.update`. Nothing starts a real claude or codex process.
 */
export function sessions(fx: Fixture, plan: Plan = {}) {
  const calls: Session[] = [];
  let validators = 0;
  const launcher = async (spec: unknown) => {
    const wt = worktreeOf(fx);
    const packet = await newestPacket(wt);
    if (!packet) throw new Error('acceptance fixture: no packet was issued');
    const tool = packet.rail === 'openai' ? 'codex' : 'claude';
    // Unique across every fake launcher of the process, so each session's commit changes a file.
    launchSerial += 1;
    const n = launchSerial;
    calls.push({
      role: packet.role,
      rail: packet.rail,
      model: packet.model,
      packet,
      text: strings(spec).join('\n'),
    });
    let fields: Record<string, unknown>;
    if (packet.role === 'implementer' && packet.update) {
      fields = (await (plan.update ?? correctUpdate)(wt, packet)) ?? readyBody(packet.update.files);
    } else if (packet.role === 'implementer') {
      const files: Record<string, string> = { [CONFLICT_FILE]: `spec side, session ${n}\n` };
      await writeFiles(wt, files);
      await git(wt, 'add', ...Object.keys(files));
      await git(wt, 'commit', '-qm', `feat(${SPEC}): implement fixture session ${n}`);
      fields = readyBody(Object.keys(files));
    } else if (packet.role === 'validator') {
      const verdict = plan.verdicts?.[validators] ?? 'VALIDATED';
      validators += 1;
      await writeFiles(wt, { [ACCEPTANCE_FILE]: `// acceptance fixture, session ${n}\n` });
      await git(wt, 'add', ACCEPTANCE_FILE);
      await git(wt, 'commit', '-qm', `test(${SPEC}): acceptance fixture session ${n}`);
      const ids = await criteriaIds(wt);
      fields = {
        verdict,
        criteria: ids.map((id, index) =>
          verdict === 'REJECTED' && index === 0
            ? {
                id,
                status: 'fail',
                duration_ms: 1,
                evidence: { command: 'node gate.js full', exit_code: 1, output: 'fail' },
              }
            : { id, status: 'pass', duration_ms: 1 },
        ),
      };
    } else {
      fields = { verdict: 'APPROVED', findings: [], pr: PR_NUMBER };
    }
    const path = join(wt, packet.result_path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      JSON.stringify({
        schema: 'result.v1',
        spec: SPEC,
        role: packet.role,
        model: packet.model,
        tool,
        head_sha: await head(wt),
        started_at: new Date().toISOString(),
        duration_ms: 1,
        ...fields,
      }),
    );
    const usage = { input_tokens: 100, output_tokens: 20 };
    const stdout =
      tool === 'codex'
        ? [
            JSON.stringify({ type: 'thread.started', thread_id: `fixture-${packet.role}` }),
            JSON.stringify({ type: 'turn.completed', usage: { ...usage, cached_input_tokens: 0 } }),
          ].join('\n')
        : JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: `fixture-${packet.role}`,
            total_cost_usd: 0.0123,
            usage,
            result: 'done',
          });
    return { exitCode: 0, stdout, stderr: '', timedOut: false };
  };
  return { calls, launcher };
}

export interface PullView {
  number: number;
  headSha: string;
  state: string;
  merged: boolean;
  mergeSha: string | null;
}

/** The SPEC-018 in-memory transport, with every call, push and merge recorded with its arguments. */
export function tracked() {
  const base = recordingTransport([]) as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const log: string[] = [];
  const pushes: Array<{ branch: string; sha: string }> = [];
  const merges: Array<{ number: number; sha: string }> = [];
  const transport = new Proxy(base, {
    get(target, name) {
      if (typeof name !== 'string') return undefined;
      const method = target[name];
      if (typeof method !== 'function') return undefined;
      return async (...args: unknown[]) => {
        log.push(name);
        if (name === 'push') pushes.push({ branch: String(args[0]), sha: String(args[1]) });
        if (name === 'merge') merges.push({ number: Number(args[0]), sha: String(args[1]) });
        return method(...args);
      };
    },
  });
  return {
    transport,
    log,
    pushes,
    merges,
    /** Moves the remote develop head (not recorded as a drive call). */
    setDevelop: async (sha: string) => {
      await base.push?.('develop', sha);
    },
    branchHead: (branch: string) => base.branchHead?.(branch) as Promise<string | null>,
    pull: (number: number) => base.pullRequest?.(number) as Promise<PullView>,
    reset: () => {
      log.length = 0;
      pushes.length = 0;
      merges.length = 0;
    },
  };
}

export type Tracker = ReturnType<typeof tracked>;

/**
 * A develop commit D on top of the factory checkout's HEAD, made in a temporary worktree so the
 * factory checkout and its branch never move. The objects live in the fixture repository.
 */
export async function developCommit(fx: Fixture, files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec048-develop-'));
  const tree = join(dir, 'tree');
  await git(fx.dir, 'worktree', 'add', '-q', '--detach', tree, 'HEAD');
  try {
    await writeFiles(tree, files);
    await git(tree, 'add', ...Object.keys(files));
    await git(tree, 'commit', '-qm', 'chore: develop moves ahead');
    return await head(tree);
  } finally {
    await git(fx.dir, 'worktree', 'remove', '--force', tree);
    await rm(dir, { recursive: true, force: true });
  }
}

/** D that changes the same line of the Expected conflict file and adds a develop-only file. */
export function conflictingDevelop(fx: Fixture): Promise<string> {
  return developCommit(fx, {
    [CONFLICT_FILE]: 'develop side\n',
    [DEVELOP_ONLY]: 'develop only\n',
  });
}

export interface Context {
  fx: Fixture;
  wt: string;
  tracker: Tracker;
}

/** An approved spec driven to `reviewing` (implementer and validator); returns V, its head. */
export async function reviewingFixture(
  options: { models?: string; plan?: Plan } = {},
): Promise<Context & { reviewed: string }> {
  const fx = await openFixture(options.models ? { models: options.models } : {});
  const tracker = tracked();
  const { launcher } = sessions(fx, options.plan);
  const result = await drive(fx, [SPEC], { launcher, transport: tracker.transport, maxSteps: 2 });
  expect(
    result.steps.map((s) => s.step),
    result.stderr,
  ).toEqual(['implementer', 'validator']);
  expect(result.steps.at(-1)?.state_after, result.stderr).toBe('reviewing');
  const wt = worktreeOf(fx);
  return { fx, wt, tracker, reviewed: await head(wt) };
}

/** Runs one drive step: the `update` step recorded for a conflicting develop. */
export async function recordUpdate(ctx: Context): Promise<void> {
  const { launcher, calls } = sessions(ctx.fx);
  const result = await drive(ctx.fx, [SPEC], {
    launcher,
    transport: ctx.tracker.transport,
    maxSteps: 1,
  });
  expect(
    result.steps.map((s) => s.step),
    result.stderr,
  ).toEqual(['update']);
  expect(calls).toEqual([]);
  expect((await events(ctx.wt)).at(-1)).toMatchObject({ to: 'implementing' });
}

/** `factory next` in the spec checkout: the update implementer packet. */
export async function issueUpdate(ctx: Context, args: string[] = []): Promise<Packet> {
  const issued = await cliAt(ctx.wt, cliEnv(ctx), ['next', SPEC, ...args]);
  expect(issued.code, issued.stderr).toBe(0);
  const packet = JSON.parse(issued.stdout) as Packet;
  expect(packet.update).toBeDefined();
  return packet;
}

/** Writes a result.v1 for the packet, bound to the checkout HEAD. */
export async function writeResult(
  root: string,
  packet: Packet,
  fields: Record<string, unknown>,
): Promise<void> {
  const path = join(root, packet.result_path);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify({
      schema: 'result.v1',
      spec: SPEC,
      role: packet.role,
      model: packet.model,
      tool: 'acceptance fixture',
      head_sha: await head(root),
      started_at: new Date().toISOString(),
      duration_ms: 1,
      ...fields,
    }),
  );
}

/** `factory submit` in the spec checkout. */
export function submitAt(ctx: Context, env: Record<string, string> = {}) {
  return cliAt(ctx.wt, { ...cliEnv(ctx), ...env }, ['submit', SPEC]);
}

/**
 * The fixture environment for a CLI child process, plus the test process's TMPDIR when it has
 * one: the child would otherwise fall back to /tmp, which a sandboxed run may not write.
 */
export function cliEnv(ctx: Context): Record<string, string> {
  const tmp = process.env.TMPDIR;
  return tmp ? { ...ctx.fx.env, TMPDIR: tmp } : { ...ctx.fx.env };
}

/** Both gate logs (factory checkout and spec checkout), for "no gate ran" checks. */
export async function gateLogs(ctx: Context): Promise<string[]> {
  return Promise.all(
    [ctx.fx.dir, ctx.wt].map((root) =>
      readFile(join(root, '.factory/gates.log'), 'utf8').catch(() => ''),
    ),
  );
}

/** Both ledgers' bytes. */
export async function bothLedgers(ctx: Context): Promise<[Buffer, Buffer]> {
  return [await ledgerBytes(ctx.fx.dir), await ledgerBytes(ctx.wt)];
}

/** The spec checkout's git state: HEAD, index entries, status and whether a merge is in progress. */
export async function checkoutState(wt: string) {
  let merging = true;
  try {
    await git(wt, 'rev-parse', '-q', '--verify', 'MERGE_HEAD');
  } catch {
    merging = false;
  }
  return {
    head: await head(wt),
    index: await git(wt, 'ls-files', '--stage'),
    status: await git(wt, 'status', '--porcelain', '--untracked-files=all'),
    merging,
  };
}

/** Porcelain status without docs/checkpoints, which the fixture tracks and the factory rewrites. */
export async function statusOutsideCheckpoints(wt: string): Promise<string> {
  return git(wt, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':!docs/checkpoints');
}

export async function parents(root: string, sha: string): Promise<string[]> {
  return (await git(root, 'rev-list', '--parents', '-n', '1', sha)).split(' ').slice(1);
}

/** The `update` events of a checkout's ledger. */
export async function updateEvents(root: string): Promise<LedgerEvent[]> {
  return (await events(root)).filter((event) => event.update !== undefined);
}

/** Rewrites a ledger file from events, chaining `prev` the way the genuine ledger does. */
export async function rechain(root: string, mutate: (list: LedgerEvent[]) => void): Promise<void> {
  const text = (await ledgerBytes(root)).toString('utf8');
  const lines = text.trimEnd().split('\n');
  const hashes: Array<(line: string) => string> = [
    (line) => createHash('sha256').update(line).digest('hex'),
    (line) => createHash('sha256').update(`${line}\n`).digest('hex'),
  ];
  const hash = hashes.find((candidate) =>
    lines.every(
      (line, index) =>
        index === 0 ||
        (JSON.parse(line) as LedgerEvent).prev === candidate(lines[index - 1] as string),
    ),
  );
  if (!hash) throw new Error('acceptance fixture: the ledger chain is not sha256 of the line');
  const write = (list: LedgerEvent[]) => {
    const out: string[] = [];
    for (const [index, event] of list.entries()) {
      if (index > 0) event.prev = hash(out[index - 1] as string);
      out.push(JSON.stringify(event));
    }
    return `${out.join('\n')}\n`;
  };
  // Control: rechaining the untouched events reproduces the genuine bytes exactly.
  expect(write(lines.map((line) => JSON.parse(line) as LedgerEvent))).toBe(text);
  const list = lines.map((line) => JSON.parse(line) as LedgerEvent);
  mutate(list);
  await writeFile(join(root, LEDGER), write(list));
}

/** Whether a pushed spec branch head equals the given SHA. */
export async function branchPushed(tracker: Tracker, sha: string): Promise<boolean> {
  return (await tracker.branchHead(BRANCH)) === sha;
}
