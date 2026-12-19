import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, vi } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { driveCommand } from '../../../src/drive/index.ts';
import type { DeliveryTransport } from '../../../src/github/index.ts';
import type { Launcher, LaunchOutcome, LaunchSpec } from '../../../src/run/types.ts';

const execFileAsync = promisify(execFile);
export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repo, 'scripts/factory.ts');
export const SPEC = 'SPEC-018';
export const SLUG = 'factory-drive';
export const DRAFT = `docs/specs/${SPEC}-${SLUG}.md`;
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
export const BRANCH = `spec/018-${SLUG}`;
export const WORKTREE = `.factory/worktrees/${SPEC}`;
export const TOKEN = 'launcher-supplied-value-123';
export const PR_NUMBER = 42;
export const MERGE_SHA = 'b'.repeat(40);
const cases: string[] = [];

export interface Fixture {
  dir: string;
  env: Record<string, string>;
  signer: KeyObject;
}

export interface Packet {
  spec: string;
  role: string;
  model: string;
  base_sha: string;
  result_path: string;
  writes: string[];
  reads: string[];
}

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

export interface LedgerEvent {
  from?: string;
  to?: string;
  prev?: string;
  failure?: string;
  [key: string]: unknown;
}

/** One behaviour per role: what the fake session does and returns. */
export interface Behaviour {
  /** 'valid' writes the role's result file, 'none' writes nothing, 'invalid' writes garbage. */
  result?: 'valid' | 'none' | 'invalid';
  /** Overrides the role's result body fields. */
  body?: Record<string, unknown>;
  exitCode?: number;
  timedOut?: boolean;
  /** total_cost_usd reported by the session. */
  cost?: number;
}

export interface Call {
  role: string;
  spec: LaunchSpec;
}

export const SEVEN_ACS = ['AC1', 'AC2', 'AC3', 'AC4', 'AC5', 'AC6', 'AC7', 'AC8'];

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

export function worktreeOf(fx: Fixture): string {
  return join(fx.dir, WORKTREE);
}

/** Runs `node scripts/factory.ts <args>` in the fixture. No launcher can be injected here. */
export function cli(
  fx: Fixture,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd: fx.dir,
      env: fx.env,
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

/**
 * A fixture repository: armed factory, a draft spec committed, a fake `npm` gate pair and an
 * origin remote that matches the configured GitHub repository. Nothing here reaches the network.
 */
export async function fixture(
  options: { armed?: boolean; budget?: string; models?: string } = {},
): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec018-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec018-key-'));
  cases.push(dir, keyDir);
  for (const sub of ['docs/specs', 'schemas', 'src']) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  await writeFile(
    join(dir, 'docs/specs/TEMPLATE.md'),
    await readFile(join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await writeFile(
    join(dir, 'models.yaml'),
    options.models ?? (await readFile(join(repo, 'models.yaml'), 'utf8')),
  );
  for (const name of (await readdir(join(repo, 'schemas'))).filter((n) => n.endsWith('.json'))) {
    await writeFile(join(dir, 'schemas', name), await readFile(join(repo, 'schemas', name)));
  }
  await cp(join(repo, 'skills'), join(dir, 'skills'), { recursive: true });
  await writeFile(
    join(dir, 'factory.yaml'),
    `armed: ${options.armed ?? true}\ngithub:\n  owner: factory-owner\n  repo: factory-repo\n  appId: 1234\n`,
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
    "import { appendFileSync } from 'node:fs';\nappendFileSync('gates.log', process.argv[2] + '\\n');\n",
  );
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicPath = join(keyDir, 'owner-public.pem');
  await writeFile(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
  await git(dir, 'init', '-q');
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
    '## Expected files\n\n- `src/**`, `README.md`\n\n## Non-goals',
  );
  draft = draft.replace(
    '{{Files, commands and schemas this spec adds or changes.}}',
    'The drive command.',
  );
  if (options.budget) draft = draft.replace('budget: default', `budget: ${options.budget}`);
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create drive fixture');
  await git(dir, 'remote', 'add', 'origin', 'https://github.com/factory-owner/factory-repo.git');
  return fx;
}

/** Owner approval through the signed challenge, as docs/workflow.md describes. */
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

export async function ledgerEvents(root: string): Promise<LedgerEvent[]> {
  const text = (await readFile(join(root, LEDGER), 'utf8').catch(() => '')).trim();
  if (!text) return [];
  return text.split('\n').map((line) => JSON.parse(line) as LedgerEvent);
}

export async function mainState(fx: Fixture) {
  return {
    head: await git(fx.dir, 'rev-parse', 'HEAD'),
    status: await git(fx.dir, 'status', '--porcelain'),
    ledger: (await ledgerBytes(fx.dir)).toString('base64'),
  };
}

/** The newest packet file under either checkout's `.factory/packets`. */
async function newestPacket(fx: Fixture): Promise<Packet | undefined> {
  let best: { path: string; mtime: number } | undefined;
  for (const root of [worktreeOf(fx), fx.dir]) {
    const base = join(root, '.factory/packets');
    const names = await readdir(base, { recursive: true }).catch(() => [] as string[]);
    for (const name of names) {
      if (!String(name).endsWith('.json')) continue;
      const path = join(base, String(name));
      const info = await stat(path);
      if (!best || info.mtimeMs >= best.mtime) best = { path, mtime: info.mtimeMs };
    }
  }
  if (!best) return undefined;
  return JSON.parse(await readFile(best.path, 'utf8')) as Packet;
}

const CRITERIA = ['AC1', 'AC2', 'AC3', 'AC4', 'AC5', 'AC6', 'AC7', 'AC8'];

/** The role-specific body of a valid result.v1 (the common fields are added by the launcher). */
function roleBody(role: string, fail: boolean): Record<string, unknown> {
  if (role === 'implementer') {
    return {
      status: 'READY',
      files: [],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
    };
  }
  if (role === 'validator') {
    if (fail) {
      return {
        verdict: 'REJECTED',
        criteria: CRITERIA.map((id) =>
          id === 'AC2'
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
      criteria: CRITERIA.map((id) => ({ id, status: 'pass', duration_ms: 1 })),
    };
  }
  return { verdict: 'APPROVED', findings: [], pr: PR_NUMBER };
}

/**
 * Fake launchers for `drive`. Every session records its role and spec, then writes the role's
 * result file into the spec checkout (the factory root during drive). No real process starts.
 */
export function fakeLaunchers(fx: Fixture, behaviour: Partial<Record<string, Behaviour>> = {}) {
  const calls: Call[] = [];
  const launcher: Launcher = async (spec) => {
    const packet = await newestPacket(fx);
    const role = packet?.role ?? 'unknown';
    calls.push({ role, spec });
    const own: Behaviour = behaviour[role] ?? {};
    const mode = own.result ?? 'valid';
    if (packet && mode !== 'none') {
      const path = join(worktreeOf(fx), packet.result_path);
      await mkdir(dirname(path), { recursive: true });
      if (mode === 'invalid') {
        await writeFile(path, '{"schema":"result.v1","status":"MAYBE"}');
      } else {
        const head = await git(spec.cwd, 'rev-parse', 'HEAD');
        const fail = own.body?.verdict === 'REJECTED';
        const body = {
          schema: 'result.v1',
          spec: SPEC,
          role: packet.role,
          model: packet.model,
          tool: 'acceptance fixture',
          head_sha: head,
          started_at: new Date().toISOString(),
          duration_ms: 1,
          ...roleBody(role, fail),
          ...(own.body ?? {}),
        };
        await writeFile(path, JSON.stringify(body));
      }
    }
    const outcome: LaunchOutcome = {
      exitCode: own.exitCode ?? 0,
      stdout: JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: `fixture-${role}`,
        total_cost_usd: own.cost ?? 0.0123,
        usage: { input_tokens: 100, output_tokens: 20 },
        result: 'done',
      }),
      stderr: '',
      timedOut: own.timedOut ?? false,
    };
    return outcome;
  };
  return { calls, launcher };
}

/** An in-memory GitHub transport with the shape of SPEC-011's delivery transport. */
export function fakeTransport(log: string[] = []) {
  let prs: { number: number; headSha: string; merged: boolean; mergeSha: string | null }[] = [];
  let remoteHead: string | null = null;
  const repository = 'factory-owner/factory-repo';
  const transport = {
    verifyIdentity: async () => undefined,
    branchHead: async () => remoteHead,
    push: async (_branch: string, sha: string) => {
      log.push('publish');
      remoteHead = sha;
    },
    findPullRequests: async () =>
      prs.map((pr) => ({
        number: pr.number,
        headRepository: repository,
        baseRepository: repository,
        headRef: BRANCH,
        baseRef: 'develop',
        headSha: pr.headSha,
        body: `Implementation delivery\n\nCloses #22`,
        state: pr.merged ? 'closed' : 'open',
        merged: pr.merged,
        mergeSha: pr.mergeSha,
      })),
    createPullRequest: async (_branch: string, body: string) => {
      const created = {
        number: PR_NUMBER,
        headRepository: repository,
        baseRepository: repository,
        headRef: BRANCH,
        baseRef: 'develop',
        headSha: remoteHead ?? '',
        body,
        state: 'open',
        merged: false,
        mergeSha: null,
      };
      prs = [
        ...prs,
        { number: PR_NUMBER, headSha: remoteHead ?? '', merged: false, mergeSha: null },
      ];
      return created;
    },
    pullRequest: async (number: number) => {
      const pr = prs.find((p) => p.number === number);
      return {
        number,
        headRepository: repository,
        baseRepository: repository,
        headRef: BRANCH,
        baseRef: 'develop',
        headSha: pr?.headSha ?? remoteHead ?? '',
        body: 'Implementation delivery\n\nCloses #22',
        state: pr?.merged ? 'closed' : 'open',
        merged: pr?.merged ?? false,
        mergeSha: pr?.mergeSha ?? null,
      };
    },
    requiredChecks: async () => [
      { trusted: true, headSha: remoteHead ?? '', name: 'gate', conclusion: 'success' },
      { trusted: true, headSha: remoteHead ?? '', name: 'commits', conclusion: 'success' },
    ],
    postMergeGate: async () => undefined,
    merge: async (number: number) => {
      log.push('merge');
      prs = prs.map((p) => (p.number === number ? { ...p, merged: true, mergeSha: MERGE_SHA } : p));
    },
    verifyMerge: async (pr: { number: number }) =>
      prs.some((p) => p.number === pr.number && p.merged && p.mergeSha === MERGE_SHA),
  };
  return transport as unknown as DeliveryTransport & Record<string, unknown>;
}

export interface DriveResult {
  refused: boolean;
  exitCode?: number;
  diagnostic: string;
  stdout: string;
  stderr: string;
  steps: Step[];
}

/**
 * Runs `driveCommand` in-process with injected launchers and transport, capturing stdout and
 * stderr. A throw is reported as a refusal, so both shapes can be asserted.
 */
export async function drive(
  fx: Fixture,
  args: string[],
  deps: { launcher: Launcher; transport?: DeliveryTransport; stepLimit?: number },
): Promise<DriveResult> {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: unknown, ...rest: unknown[]) => {
      out.push(String(chunk));
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
      done?.();
      return true;
    });
  const errSpy = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: unknown, ...rest: unknown[]) => {
      err.push(String(chunk));
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined;
      done?.();
      return true;
    });
  try {
    const outcome = (await driveCommand(fx.dir, loadSchemas(join(fx.dir, 'schemas')), args, {
      env: { ...fx.env, GITHUB_APP_TOKEN: TOKEN },
      ...deps,
    } as never)) as { exitCode: number; diagnostic?: string };
    return finish(out, err, {
      refused: false,
      exitCode: outcome.exitCode,
      diagnostic: outcome.diagnostic ?? '',
    });
  } catch (error) {
    return finish(out, err, { refused: true, diagnostic: (error as Error).message });
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

function finish(
  out: string[],
  err: string[],
  base: { refused: boolean; exitCode?: number; diagnostic: string },
): DriveResult {
  const stdout = out.join('').trim();
  const steps = stdout
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line) as Step);
  return { ...base, stdout, stderr: err.join('').trim(), steps };
}

/** Exit code of a drive result, whether it returned an outcome or refused by throwing. */
export function exitOf(result: DriveResult): number {
  return result.refused ? 1 : (result.exitCode ?? -1);
}

export function roles(calls: Call[]): string[] {
  return calls.map((c) => c.role);
}

export { expect };
