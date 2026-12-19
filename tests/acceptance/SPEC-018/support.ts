import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
// `loadSchemas` is not named in the docs; it is the only import outside docs/drive.md.
import { loadSchemas } from '../../../src/contracts/index.ts';
import { driveCommand } from '../../../src/drive/index.ts';

const execFileAsync = promisify(execFile);
export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repo, 'scripts/factory.ts');
export const SPEC = 'SPEC-018';
export const SLUG = 'factory-drive';
export const DRAFT = `docs/specs/${SPEC}-${SLUG}.md`;
/** docs/contracts.md: one event per line of docs/ledger/SPEC-NNN.jsonl. */
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
/** docs/drive.md: spec/NNN-<slug> on .factory/worktrees/SPEC-NNN. */
export const BRANCH = `spec/018-${SLUG}`;
export const WORKTREE = `.factory/worktrees/${SPEC}`;
/** Dummy token; the factory only receives it through the documented `token` option. */
export const TOKEN = 'launcher-supplied-value-123';
export const PR_NUMBER = 42;
export const OWNER = 'factory-owner';
export const REPO = 'factory-repo';
export const REPOSITORY = `${OWNER}/${REPO}`;
const cases: string[] = [];

/**
 * The fixture's models.yaml, written from schemas/models.v1.json. The implementer and validator
 * models differ on each rail, so the default assignment passes the independence checks.
 */
export const MODELS_YAML = `schema: models.v1
default_rail: claude
rails:
  claude:
    planner:
      model: claude-opus-5-5
    implementer:
      model: claude-sonnet-5-5
    validator:
      model: claude-haiku-5-5
    reviewer:
      model: claude-haiku-5-5
    pr-reviewer:
      model: claude-haiku-5-5
    tiers:
      small: claude-haiku-5-5
      mid: claude-sonnet-5-5
      large: claude-opus-5-5
  openai:
    planner:
      model: gpt-6-sol
    implementer:
      model: gpt-6-sol
    validator:
      model: gpt-6-luna
    reviewer:
      model: gpt-6-luna
    pr-reviewer:
      model: gpt-6-luna
    tiers:
      small: gpt-6-luna
      mid: gpt-6-sol
      large: gpt-6-sol
tasks:
  search: small
  inventory: small
  implementation: mid
  tests: mid
  review: mid
  architecture: large
  synthesis: large
  decision: large
`;

export interface Fixture {
  dir: string;
  env: Record<string, string>;
  signer: KeyObject;
}

/** packet.v1 fields the harness reads (docs/workflow.md, schemas/packet.v1.json). */
export interface Packet {
  spec: string;
  role: string;
  rail: string;
  model: string;
  base_sha: string;
  result_path: string;
  writes: string[];
  reads: string[];
}

/** One line of drive's stdout (docs/drive.md). */
export interface Step {
  spec: string;
  step: string;
  role: string;
  tool: string;
  state_before: string;
  state_after: string;
  exit_code: number;
  resumed?: boolean;
  failure?: string;
}

/** Fields of docs/drive.md's ledger events that the harness reads (schemas/ledger-event.v1.json). */
export interface LedgerEvent {
  from?: string | null;
  to?: string;
  prev?: string | null;
  failure?: string;
  [key: string]: unknown;
}

/** One behaviour per role: what the fake session does and returns. */
export interface Behaviour {
  /** 'valid' writes the role's result file, 'none' writes nothing, 'invalid' writes garbage. */
  result?: 'valid' | 'none' | 'invalid';
  /** Overrides the role's result fields (result.v1). */
  body?: Record<string, unknown>;
  exitCode?: number;
  timedOut?: boolean;
  /** total_cost_usd reported by the session. */
  cost?: number;
}

/** What the fake launcher saw for one session: the packet the factory issued. */
export interface Call {
  role: string;
  rail: string;
  /** Tool of the rail: claude or codex (docs/drive.md). */
  tool: string;
  model: string;
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

export function worktreeOf(fx: Fixture): string {
  return join(fx.dir, WORKTREE);
}

/** Runs `node scripts/factory.ts <args>` with the given working directory. */
export function cliAt(
  cwd: string,
  env: Record<string, string>,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) =>
      resolve({ code: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() }),
    );
    child.stdin.end();
  });
}

export function cli(fx: Fixture, args: string[]) {
  return cliAt(fx.dir, fx.env, args);
}

/**
 * A fixture repository: armed factory, a draft spec committed, fake gate scripts and an origin
 * remote that matches the configured GitHub repository. Nothing here reaches the network.
 */
export async function fixture(
  options: { armed?: boolean; budget?: string; models?: string } = {},
): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec018-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec018-key-'));
  cases.push(dir, keyDir);
  await mkdir(join(dir, 'docs/specs'), { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(
    join(dir, 'docs/specs/TEMPLATE.md'),
    await readFile(join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await cp(join(repo, 'schemas'), join(dir, 'schemas'), { recursive: true });
  // Role skills are read by `run` from <repo>/skills (docs/skills.md).
  await cp(join(repo, 'skills'), join(dir, 'skills'), { recursive: true });
  await writeFile(join(dir, 'models.yaml'), options.models ?? MODELS_YAML);
  await writeFile(
    join(dir, 'factory.yaml'),
    `armed: ${options.armed ?? true}\ngithub:\n  owner: ${OWNER}\n  repo: ${REPO}\n  appId: 1234\n`,
  );
  // The ledger is untracked in the main checkout (the worktree receives a copy of it).
  await writeFile(join(dir, '.gitignore'), '.factory/\ndocs/ledger/\n');
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      type: 'module',
      scripts: { 'gate:fast': 'node gate.js fast', 'gate:full': 'node gate.js full' },
    }),
  );
  // The gate log goes under the ignored .factory/ directory so the checkout stays clean.
  await writeFile(
    join(dir, 'gate.js'),
    "import { appendFileSync, mkdirSync } from 'node:fs';\nmkdirSync('.factory', { recursive: true });\nappendFileSync('.factory/gates.log', process.argv[2] + '\\n');\n",
  );
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicPath = join(keyDir, 'owner-public.pem');
  await writeFile(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
  await git(dir, 'init', '-q', '-b', 'develop');
  await git(dir, 'config', 'user.name', 'Acceptance Fixture');
  await git(dir, 'config', 'user.email', 'fixture@example.invalid');
  const fx: Fixture = {
    dir,
    env: {
      HOME: process.env.HOME ?? '',
      PATH: process.env.PATH ?? '',
      FACTORY_OWNER_PUBLIC_KEY: publicPath,
    },
    signer: privateKey,
  };
  const created = await cli(fx, [
    'new',
    SPEC,
    SLUG,
    '--title',
    'Drive an approved spec to develop',
    '--milestone',
    'M3',
    '--issue',
    '22',
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  let draft = await readFile(join(dir, DRAFT), 'utf8');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`\n\n## Non-goals',
  );
  draft = draft.replace(/\{\{[^}]*\}\}/g, 'Fixture text.');
  if (options.budget) draft = draft.replace('budget: default', `budget: ${options.budget}`);
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create drive fixture');
  await git(dir, 'remote', 'add', 'origin', `https://github.com/${REPOSITORY}.git`);
  return fx;
}

/** Owner approval through the signed challenge (docs/workflow.md). */
export async function approve(fx: Fixture): Promise<void> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  expect(challenge.code).toBe(0);
  const bytes = Buffer.from(challenge.stdout);
  const token = `${bytes.toString('base64url')}.${sign(null, bytes, fx.signer).toString('base64url')}`;
  const approved = await new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, 'approve', SPEC], {
      cwd: fx.dir,
      env: fx.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? -1));
    child.stdin.end(`${token}\n`);
  });
  expect(approved).toBe(0);
}

export async function approvedFixture(options: Parameters<typeof fixture>[0] = {}) {
  const fx = await fixture(options);
  await approve(fx);
  return fx;
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

export async function ledgerBytes(root: string): Promise<Buffer> {
  return readFile(join(root, LEDGER)).catch(() => Buffer.alloc(0));
}

export async function mainState(fx: Fixture) {
  return {
    head: await git(fx.dir, 'rev-parse', 'HEAD'),
    status: await git(fx.dir, 'status', '--porcelain'),
    ledger: (await ledgerBytes(fx.dir)).toString('base64'),
  };
}

/** The newest packet of the spec checkout (docs/workflow.md: .factory/packets/<id>/<tip>.json). */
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

/**
 * The acceptance criteria ids of the fixture spec, read from its draft file. A validator result
 * must list exactly these criteria (docs/drive.md), so the fake reads them rather than assuming them.
 */
async function specCriteria(wt: string): Promise<string[]> {
  const text = await readFile(join(wt, DRAFT), 'utf8');
  const ids = [...text.matchAll(/^### (AC\d+):/gm)].map((match) => match[1] as string);
  if (ids.length === 0) throw new Error('acceptance fixture: the spec declares no criteria');
  return ids;
}

/** The role-specific fields of a result.v1 (schemas/result.v1.json). */
function roleFields(
  role: string,
  behaviour: Behaviour,
  criteria: string[],
): Record<string, unknown> {
  if (role === 'implementer') {
    return {
      status: 'READY',
      files: [],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
    };
  }
  if (role === 'validator') {
    if (behaviour.body?.verdict === 'REJECTED') {
      return {
        verdict: 'REJECTED',
        // The first criterion of the spec fails; every other one passes.
        criteria: criteria.map((id, index) =>
          index === 0
            ? {
                id,
                status: 'fail',
                duration_ms: 1,
                evidence: { command: 'node gate.js full', exit_code: 1, output: 'fail' },
              }
            : { id, status: 'pass', duration_ms: 1 },
        ),
      };
    }
    return {
      verdict: 'VALIDATED',
      criteria: criteria.map((id) => ({ id, status: 'pass', duration_ms: 1 })),
    };
  }
  return { verdict: 'APPROVED', findings: [], pr: PR_NUMBER };
}

/**
 * Fake sessions for `drive`. Each launch reads the packet the factory issued in the spec
 * checkout, writes the role's result at its result_path when asked, and returns the session
 * outcome. Nothing starts a real claude or codex process.
 *
 * The launch-spec and launch-outcome shapes are not documented; the harness passes the
 * outcome as `{ exitCode, stdout, stderr, timedOut }`, and stdout matches what each tool prints
 * (Claude Code `--output-format json`, or Codex `--json` events) so the run parser accepts it.
 */
export function fakeLaunchers(fx: Fixture, behaviour: Partial<Record<string, Behaviour>> = {}) {
  const calls: Call[] = [];
  const wt = worktreeOf(fx);
  const launcher = async (_spec: unknown) => {
    const packet = await newestPacket(wt);
    const role = packet?.role ?? 'unknown';
    const own: Behaviour = behaviour[role] ?? {};
    const tool = packet?.rail === 'openai' ? 'codex' : 'claude';
    calls.push({ role, rail: packet?.rail ?? '', tool, model: packet?.model ?? '' });
    const mode = own.result ?? 'valid';
    // A validation delivery carries its acceptance tests in its own commit (docs/workflow.md).
    if (packet && role === 'validator' && mode === 'valid' && own.body?.verdict !== 'REJECTED') {
      const dir = join(wt, 'tests/acceptance', SPEC);
      await mkdir(dir, { recursive: true });
      // Each round rewrites the file so the commit is never empty (a later round changes the tip).
      await writeFile(
        join(dir, 'fixture.test.ts'),
        `// acceptance fixture, written from the spec (session ${calls.length})\n`,
      );
      await git(wt, 'add', 'tests/acceptance');
      await git(wt, 'commit', '-qm', `test(${SPEC}): add acceptance fixture`);
    }
    if (packet && mode !== 'none') {
      const path = join(wt, packet.result_path);
      await mkdir(dirname(path), { recursive: true });
      if (mode === 'invalid') {
        await writeFile(path, '{"schema":"result.v1","status":"MAYBE"}');
      } else {
        const head = await git(wt, 'rev-parse', 'HEAD');
        const body = {
          schema: 'result.v1',
          spec: SPEC,
          role: packet.role,
          model: packet.model,
          tool: tool,
          head_sha: head,
          started_at: new Date().toISOString(),
          duration_ms: 1,
          ...roleFields(role, own, await specCriteria(wt)),
          ...(own.body ?? {}),
        };
        await writeFile(path, JSON.stringify(body));
      }
    }
    const usage = { input_tokens: 100, output_tokens: 20 };
    const stdout =
      tool === 'codex'
        ? [
            JSON.stringify({ type: 'thread.started', thread_id: `fixture-${role}` }),
            JSON.stringify({ type: 'turn.completed', usage: { ...usage, cached_input_tokens: 0 } }),
          ].join('\n')
        : JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: `fixture-${role}`,
            total_cost_usd: own.cost ?? 0.0123,
            usage,
            result: 'done',
          });
    return { exitCode: own.exitCode ?? 0, stdout, stderr: '', timedOut: own.timedOut ?? false };
  };
  return { calls, launcher };
}

/** In-memory DeliveryTransport (docs/drive.md): head is the pushed HEAD; only open PRs are listed. */
export function recordingTransport(log: string[] = []): unknown {
  interface PullState {
    number: number;
    headRef: string;
    headSha: string;
    body: string;
    state: 'open' | 'closed';
    merged: boolean;
    mergeSha: string | null;
  }
  const heads = new Map<string, string>();
  const pulls: PullState[] = [];
  const view = (pull: PullState) => ({
    number: pull.number,
    headRepository: REPOSITORY,
    baseRepository: REPOSITORY,
    headRef: pull.headRef,
    baseRef: 'develop',
    headSha: pull.headSha,
    body: pull.body,
    state: pull.state,
    merged: pull.merged,
    mergeSha: pull.mergeSha,
  });
  const find = (number: number): PullState => {
    const pull = pulls.find((p) => p.number === number);
    if (!pull) throw new Error(`acceptance fixture: no pull request ${number}`);
    return pull;
  };
  const methods = {
    async verifyIdentity() {},
    async branchHead(branch: string) {
      return heads.get(branch) ?? null;
    },
    async push(branch: string, sha: string) {
      heads.set(branch, sha);
      // An open pull request follows its branch, as on GitHub.
      for (const pull of pulls)
        if (pull.headRef === branch && pull.state === 'open') pull.headSha = sha;
    },
    async findPullRequests(branch: string) {
      return pulls.filter((p) => p.headRef === branch && p.state === 'open').map(view);
    },
    async createPullRequest(branch: string, body: string) {
      const headSha = heads.get(branch);
      if (!headSha) throw new Error(`acceptance fixture: branch ${branch} was not pushed`);
      const pull: PullState = {
        number: PR_NUMBER,
        headRef: branch,
        headSha,
        body,
        state: 'open',
        merged: false,
        mergeSha: null,
      };
      pulls.push(pull);
      return view(pull);
    },
    async pullRequest(number: number) {
      return view(find(number));
    },
    async requiredChecks(pr: { headSha: string }) {
      return ['gate', 'commits'].map((name) => ({
        name,
        headSha: pr.headSha,
        trusted: true,
        conclusion: 'success',
      }));
    },
    async postMergeGate() {},
    async merge(number: number, sha: string) {
      const pull = find(number);
      if (pull.headSha !== sha) throw new Error('acceptance fixture: merge sha is not the head');
      pull.state = 'closed';
      pull.merged = true;
      pull.mergeSha = sha;
    },
    async verifyMerge(pr: { number: number }) {
      const pull = find(pr.number);
      return pull.merged && pull.mergeSha !== null;
    },
  };
  return new Proxy(methods as Record<string, (...args: unknown[]) => Promise<unknown>>, {
    get(target, name) {
      if (typeof name !== 'string' || !(name in target)) return undefined;
      return async (...args: unknown[]) => {
        log.push(name);
        return target[name]?.(...args);
      };
    },
  });
}

export interface DriveResult {
  /** The exit code drive resolved with, or 2 or 1 from a rejected usage or refusal error. */
  exitCode: number;
  /** Parsed step lines from stdout (docs/drive.md). */
  steps: Step[];
  stdout: string;
  stderr: string;
  /** Set when drive rejected instead of resolving. */
  error?: string | undefined;
}

export interface DriveDeps {
  launcher: (spec: unknown) => Promise<unknown>;
  transport?: unknown;
  maxSteps?: number;
}

/**
 * Runs `driveCommand` in-process. Step lines and diagnostics come through the documented
 * `stdout` and `stderr` options; no process streams are spied on.
 */
export async function drive(fx: Fixture, args: string[], deps: DriveDeps): Promise<DriveResult> {
  const out: string[] = [];
  const err: string[] = [];
  const options: Record<string, unknown> = {
    env: fx.env,
    token: TOKEN,
    sync: async () => 0,
    launcher: deps.launcher,
    transport: deps.transport ?? recordingTransport(),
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
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Step);
  return { exitCode, steps, stdout, stderr: err.join('').trim(), error };
}

export { expect };
