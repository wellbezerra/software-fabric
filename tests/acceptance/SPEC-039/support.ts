// Acceptance support for SPEC-039, written from the spec, docs/contracts.md, docs/workflow.md,
// docs/drive.md and the public schemas. It never imports the checkpoint implementation; the only
// in-process entry points are the documented `driveCommand` and `loadSchemas` (docs/drive.md).
import { execFile, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { driveCommand } from '../../../src/drive/index.ts';
import { OWNER, PR_NUMBER, REPO, transport } from './transport.ts';

const execFileAsync = promisify(execFile);
export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repo, 'scripts/factory.ts');
export const SPEC = 'SPEC-090';
export const SLUG = 'checkpoint-fixture';
export const ISSUE = 77;
export const DRAFT = `docs/specs/${SPEC}-${SLUG}.md`;
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
export const CHECKPOINT = `docs/checkpoints/${SPEC}.json`;
export const WORKTREE = `.factory/worktrees/${SPEC}`;
export const FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
export const SENTINEL = 'SENTINEL-do-not-leak-7f3a';
const REPOSITORY = `${OWNER}/${REPO}`;
const TOKEN = 'launcher-supplied-value-123';
const cases: string[] = [];

/** Claude validator (haiku) differs from tiers.large (opus), as ADR 0005 asks of fixtures. */
const MODELS_YAML = `schema: models.v1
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

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Checkpoint {
  schema: string;
  spec: string;
  issue: number;
  state: string;
  tip: string;
  round: number | null;
  ts: string;
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

/** Runs a git command and returns its exit code and streams instead of throwing. */
export function gitRun(cwd: string, args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: unknown }).code as number) : 0;
      resolve({ code: typeof code === 'number' ? code : 1, stdout, stderr });
    });
  });
}

/** `node scripts/factory.ts <args>` with untrimmed streams, so exact bytes can be compared. */
export function cliAt(
  cwd: string,
  env: Record<string, string>,
  args: string[],
  input = '',
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end(input);
  });
}

export function cli(fx: Fixture, args: string[], input = ''): Promise<Run> {
  return cliAt(fx.dir, fx.env, args, input);
}

export function worktreeOf(fx: Fixture): string {
  return join(fx.dir, WORKTREE);
}

/**
 * A temporary repository with an armed factory and a draft spec created by `factory new`.
 * With `tooling`, the repository also carries copies of scripts/ and src/ and uses the
 * repository's Git hooks, so `git commit` exercises the real pre-commit hook.
 */
export async function fixture(options: { tooling?: boolean } = {}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec039-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec039-key-'));
  cases.push(dir, keyDir);
  await mkdir(join(dir, 'docs/specs'), { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(
    join(dir, 'docs/specs/TEMPLATE.md'),
    await readFile(join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await cp(join(repo, 'schemas'), join(dir, 'schemas'), { recursive: true });
  await cp(join(repo, 'skills'), join(dir, 'skills'), { recursive: true });
  if (options.tooling) {
    await cp(join(repo, 'src'), join(dir, 'src'), { recursive: true });
    await cp(join(repo, 'scripts'), join(dir, 'scripts'), { recursive: true });
    await symlink(join(repo, 'node_modules'), join(dir, 'node_modules'));
  }
  await writeFile(join(dir, 'models.yaml'), MODELS_YAML);
  await writeFile(
    join(dir, 'factory.yaml'),
    `armed: true\ngithub:\n  owner: ${OWNER}\n  repo: ${REPO}\n  appId: 1234\n`,
  );
  await writeFile(join(dir, '.gitignore'), '.factory/\ndocs/ledger/\n');
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      type: 'module',
      scripts: { 'gate:fast': 'node gate.js fast', 'gate:full': 'node gate.js full' },
    }),
  );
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
  if (options.tooling) {
    await writeFile(join(dir, '.git/info/exclude'), '/node_modules\n');
  }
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
    'Checkpoint fixture',
    '--milestone',
    'M4',
    '--issue',
    String(ISSUE),
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  let draft = await readFile(join(dir, DRAFT), 'utf8');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`\n\n## Non-goals',
  );
  draft = draft.replace(/\{\{[^}]*\}\}/g, 'Fixture text.');
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  // Everything but the generated checkpoint; tests that need it committed commit it themselves.
  const paths = ['.gitignore', 'package.json', 'gate.js', 'models.yaml', 'factory.yaml'];
  await git(dir, 'add', ...paths, 'docs/specs', 'schemas', 'skills', 'src');
  if (options.tooling) await git(dir, 'add', 'scripts');
  await git(dir, 'commit', '-qm', 'test: create checkpoint fixture');
  await git(dir, 'remote', 'add', 'origin', `https://github.com/${REPOSITORY}.git`);
  return fx;
}

/** Enables the repository's own hooks (docs/hooks.md) in the fixture and its worktrees. */
export async function useHooks(fx: Fixture): Promise<void> {
  await git(fx.dir, 'config', 'core.hooksPath', join(repo, '.githooks'));
}

/** The owner's signed token for the current challenge (docs/workflow.md). */
export async function token(fx: Fixture, signer: KeyObject = fx.signer): Promise<string> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  if (challenge.code !== 0) throw new Error(`challenge failed: ${challenge.stderr}`);
  const bytes = Buffer.from(challenge.stdout.trim());
  return `${bytes.toString('base64url')}.${sign(null, bytes, signer).toString('base64url')}`;
}

export async function approveWith(fx: Fixture, value: string): Promise<Run> {
  return cli(fx, ['approve', SPEC], `${value}\n`);
}

export async function approve(fx: Fixture): Promise<void> {
  const run = await approveWith(fx, await token(fx));
  if (run.code !== 0) throw new Error(`approve failed: ${run.stderr}`);
}

export async function setArmed(fx: Fixture, armed: boolean): Promise<void> {
  await writeFile(
    join(fx.dir, 'factory.yaml'),
    `armed: ${armed}\ngithub:\n  owner: ${OWNER}\n  repo: ${REPO}\n  appId: 1234\n`,
  );
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

export async function read(path: string): Promise<Buffer | null> {
  return readFile(path).catch(() => null);
}

export function ledgerLines(text: string): string[] {
  return text.split('\n').filter((line) => line !== '');
}

/**
 * The independent projection of a ledger (docs/contracts.md): the last event's spec, issue, `to`
 * state and ts, the SHA-256 of its line as the tip, and the latest recorded round. It also checks
 * the hash links, so it only projects verified history. `count` projects a prefix.
 */
export function project(text: string, count?: number): Checkpoint {
  const lines = ledgerLines(text).slice(0, count);
  if (lines.length === 0) throw new Error('projection of an empty ledger');
  let prev: string | null = null;
  let round: number | null = null;
  for (const line of lines) {
    const event = JSON.parse(line) as { prev: string | null; round?: number };
    if (event.prev !== prev) throw new Error('ledger fixture is not a verified chain');
    if (typeof event.round === 'number') round = event.round;
    prev = sha256(line);
  }
  const last = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
  return {
    schema: 'checkpoint.v1',
    spec: last.spec as string,
    issue: last.issue as number,
    state: last.to as string,
    tip: prev as string,
    round,
    ts: last.ts as string,
  };
}

/** Canonical compact JSON of the requested fields, in the checkpoint's field order. */
export function canonical(cp: Checkpoint, fields: readonly string[] = FIELDS): string {
  const out: Record<string, unknown> = {};
  for (const field of FIELDS) if (fields.includes(field)) out[field] = cp[field];
  return JSON.stringify(out);
}

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => unknown;
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
let validator: ReturnType<Ajv2020['compile']> | undefined;

export async function schemaErrors(value: unknown): Promise<string> {
  if (!validator) {
    const schema = JSON.parse(await readFile(join(repo, 'schemas/checkpoint.v1.json'), 'utf8'));
    validator = ajv.compile(schema);
  }
  return validator(value) ? '' : JSON.stringify(validator.errors);
}

/** Every path under root (except .git) with its type and content hash. */
export async function tree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(dir: string): Promise<void> {
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      const rel = relative(root, path);
      if (rel === '.git' || rel === 'node_modules') continue;
      const info = await lstat(path);
      if (info.isSymbolicLink()) out[rel] = `link:${await readlink(path)}`;
      else if (info.isDirectory()) {
        out[rel] = `dir:${info.mode}`;
        await walk(path);
      } else out[rel] = `file:${info.mode}:${sha256(await readFile(path))}`;
    }
  }
  await walk(root);
  return out;
}

// ---- drive with fake sessions (docs/drive.md "Offline use") ----

interface Packet {
  role: string;
  rail: string;
  model: string;
  result_path: string;
}

export interface Session {
  role: string;
  wt: string;
  /** Ledger and checkpoint bytes of the checkout when the session started. */
  ledger: string;
  checkpoint: Buffer | null;
}

export interface Behaviour {
  verdict?: 'VALIDATED' | 'REJECTED';
  /** The implementer commits a change under src/ and lists it. */
  commit?: boolean;
  /** Runs inside the session, before its result is written. */
  act?: (session: Session) => Promise<void>;
}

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
  return best ? (JSON.parse(await readFile(best.path, 'utf8')) as Packet) : undefined;
}

/**
 * A launcher that plays each role: `plan(role, n)` gives the behaviour of the n-th session of a
 * role (0-based). Every session start is recorded with the checkout's ledger and checkpoint.
 */
export function launchers(plan: (role: string, n: number) => Behaviour = () => ({})) {
  const sessions: Session[] = [];
  const counts: Record<string, number> = {};
  const launcher = async (spec: unknown) => {
    const wt = (spec as { cwd: string }).cwd;
    const packet = await newestPacket(wt);
    const role = packet?.role ?? 'unknown';
    const n = counts[role] ?? 0;
    counts[role] = n + 1;
    const session: Session = {
      role,
      wt,
      ledger: ((await read(join(wt, LEDGER))) ?? Buffer.alloc(0)).toString('utf8'),
      checkpoint: await read(join(wt, CHECKPOINT)),
    };
    sessions.push(session);
    const own = plan(role, n);
    if (own.act) await own.act(session);
    const tool = packet?.rail === 'openai' ? 'codex' : 'claude';
    if (packet) {
      const criteria = [
        ...(await readFile(join(wt, DRAFT), 'utf8')).matchAll(/^### (AC\d+):/gm),
      ].map((m) => m[1] as string);
      let fields: Record<string, unknown>;
      if (role === 'implementer') {
        const files: string[] = [];
        if (own.commit) {
          const path = `src/change-${sessions.length}.txt`;
          await writeFile(join(wt, path), `implementation ${sessions.length}\n`);
          await git(wt, 'add', path);
          await git(wt, 'commit', '-qm', `fix(${SPEC}): implementation change`);
          files.push(path);
        }
        fields = {
          status: 'READY',
          files,
          gates: [{ name: 'gate:fast', status: 'pass' }],
          deviations: [],
        };
      } else if (role === 'validator' && own.verdict === 'REJECTED') {
        fields = {
          verdict: 'REJECTED',
          criteria: criteria.map((id, i) =>
            i === 0
              ? {
                  id,
                  status: 'fail',
                  duration_ms: 1,
                  evidence: { command: 'node gate.js full', exit_code: 1, output: 'fail' },
                }
              : { id, status: 'pass', duration_ms: 1 },
          ),
        };
      } else if (role === 'validator') {
        const dir = join(wt, 'tests/acceptance', SPEC);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'fixture.test.ts'), `// fixture session ${sessions.length}\n`);
        await git(wt, 'add', `tests/acceptance/${SPEC}`);
        await git(wt, 'commit', '-qm', `test(${SPEC}): add acceptance fixture`);
        fields = {
          verdict: 'VALIDATED',
          criteria: criteria.map((id) => ({ id, status: 'pass', duration_ms: 1 })),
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
          role,
          model: packet.model,
          tool,
          head_sha: await git(wt, 'rev-parse', 'HEAD'),
          started_at: new Date().toISOString(),
          duration_ms: 1,
          ...fields,
        }),
      );
    }
    const stdout =
      tool === 'codex'
        ? JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
        : JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: false,
            session_id: `fixture-${role}`,
            total_cost_usd: 0.01,
            usage: { input_tokens: 100, output_tokens: 20 },
            result: 'done',
          });
    return { exitCode: 0, stdout, stderr: '', timedOut: false };
  };
  return { sessions, launcher };
}

export interface DriveRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** One shared transport per fixture, so a later drive sees the PR an earlier one published. */
const transports = new WeakMap<Fixture, unknown>();

export async function drive(
  fx: Fixture,
  args: string[],
  launcher: (spec: unknown) => Promise<unknown>,
  maxSteps?: number,
): Promise<DriveRun> {
  if (!transports.has(fx)) transports.set(fx, transport());
  const out: string[] = [];
  const err: string[] = [];
  const options: Record<string, unknown> = {
    env: fx.env,
    token: TOKEN,
    sync: async () => 0,
    launcher,
    transport: transports.get(fx),
    stdout: (text: string) => out.push(text),
    stderr: (text: string) => err.push(text),
  };
  if (maxSteps !== undefined) options.maxSteps = maxSteps;
  try {
    const outcome = await driveCommand(
      fx.dir,
      loadSchemas(join(fx.dir, 'schemas')),
      args,
      options as never,
    );
    return { exitCode: outcome.exitCode, stdout: out.join(''), stderr: err.join('') };
  } catch (failure) {
    const error = failure as { exitCode?: unknown; message?: string };
    return {
      exitCode: typeof error.exitCode === 'number' ? error.exitCode : 1,
      stdout: out.join(''),
      stderr: `${err.join('')}${error.message ?? String(failure)}`,
    };
  }
}
