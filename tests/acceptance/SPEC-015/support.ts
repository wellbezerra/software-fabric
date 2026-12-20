import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import type { Launcher, LaunchSpec, RunOutcome } from '../../../src/run/types.ts';

const execFileAsync = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const factoryScript = join(repo, 'scripts/factory.ts');
export const SPEC = 'SPEC-015';
export const ISSUE = 19;
export const DRAFT = 'docs/specs/SPEC-015-cost-ceiling.md';
export const LEDGER = 'docs/ledger/SPEC-015.jsonl';
const SLUG = 'cost-ceiling';
const cases: string[] = [];

export interface Fixture {
  dir: string;
  keyDir: string;
  guardBin: string;
  env: Record<string, string>;
  privateKey: KeyObject;
}

export interface Assignment {
  spec: string;
  role: string;
  model: string;
  base_sha: string;
  result_path: string;
  writes: string[];
  reads: string[];
}

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export type Event = Record<string, unknown>;

function findOnPath(name: string): string {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error(`${name} not found on PATH`);
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

export async function cli(
  fx: Fixture,
  args: string[],
  options: { input?: string } = {},
): Promise<Result> {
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
    child.stdin.end(options.input);
  });
}

/** A fixture repository with an armed factory and one draft spec, committed. */
export async function fixture(factoryYaml = 'armed: true\n'): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec015-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec015-kdir-'));
  const guardBin = await mkdtemp(join(tmpdir(), 'factory-spec015-bin-'));
  cases.push(dir, keyDir, guardBin);
  // PATH holds only git, so no factory command can reach a real `claude` binary.
  await symlink(findOnPath('git'), join(guardBin, 'git'));
  for (const sub of ['docs/specs', 'schemas', 'src']) {
    await mkdir(join(dir, sub), { recursive: true });
  }
  await writeFile(
    join(dir, 'docs/specs/TEMPLATE.md'),
    await readFile(join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await writeFile(join(dir, 'models.yaml'), await readFile(join(repo, 'models.yaml')));
  for (const name of (await readdir(join(repo, 'schemas'))).filter((n) => n.endsWith('.json'))) {
    await writeFile(join(dir, 'schemas', name), await readFile(join(repo, 'schemas', name)));
  }
  await cp(join(repo, 'skills'), join(dir, 'skills'), { recursive: true });
  await writeFile(join(dir, 'factory.yaml'), factoryYaml);
  await writeFile(join(dir, '.gitignore'), '.factory/\ndocs/ledger/\n');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPath = join(keyDir, 'owner-public.pem');
  await writeFile(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }));
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.name', 'Acceptance Fixture');
  await git(dir, 'config', 'user.email', 'fixture@example.invalid');
  const fx: Fixture = {
    dir,
    keyDir,
    guardBin,
    env: { HOME: process.env.HOME ?? '', PATH: guardBin, FACTORY_OWNER_PUBLIC_KEY: publicKeyPath },
    privateKey,
  };
  const created = await cli(fx, [
    'new',
    SPEC,
    SLUG,
    '--title',
    'Enforce a cost ceiling per spec',
    '--milestone',
    'M3',
    '--issue',
    String(ISSUE),
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  let draft = await readFile(join(dir, DRAFT), 'utf8');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`, `README.md`\n\n## Non-goals',
  );
  draft = draft.replace(
    '{{Files, commands and schemas this spec adds or changes.}}',
    'The budget commands.',
  );
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create cost fixture');
  return fx;
}

/** Rewrites the front matter fields the budget rules read. Bytes change, so run only before approval. */
export async function setFrontMatter(
  fx: Fixture,
  fields: { kind: string; risk: string; budget: string },
): Promise<void> {
  const path = join(fx.dir, DRAFT);
  const text = await readFile(path, 'utf8');
  const next = text
    .replace(/^kind: .*$/m, `kind: ${fields.kind}`)
    .replace(/^risk: .*$/m, `risk: ${fields.risk}`)
    .replace(/^budget: .*$/m, `budget: ${fields.budget}`);
  await writeFile(path, next);
}

/** Produces a Claude-style token: base64url JSON, a period and a base64url Ed25519 signature. */
export function signed(payload: string, key: KeyObject): string {
  const bytes = Buffer.from(payload);
  return `${bytes.toString('base64url')}.${sign(null, bytes, key).toString('base64url')}`;
}

export async function budget(fx: Fixture): Promise<Result> {
  return cli(fx, ['budget', SPEC]);
}

export async function ledgerEvents(fx: Fixture): Promise<Event[]> {
  const text = await readFile(join(fx.dir, LEDGER), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Event);
}

export async function ledgerBytes(fx: Fixture): Promise<Buffer> {
  return readFile(join(fx.dir, LEDGER));
}

/** Approves the draft and issues the implementer assignment. The spec stays armed. */
export async function armed(fx: Fixture): Promise<Assignment> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  expect(challenge.code).toBe(0);
  const approved = await cli(fx, ['approve', SPEC], {
    input: `${signed(challenge.stdout, fx.privateKey)}\n`,
  });
  expect(approved.code).toBe(0);
  return assign(fx);
}

export async function assign(fx: Fixture): Promise<Assignment> {
  const out = await cli(fx, ['next', SPEC, '--rail', 'claude']);
  expect(out.code).toBe(0);
  return JSON.parse(out.stdout) as Assignment;
}

/** A fake session: writes a valid result file and reports the given cost in its JSON output. */
export function fakeLauncher(fx: Fixture, packet: Assignment, cost: number) {
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (spec) => {
    calls.push(spec);
    const head = await git(spec.cwd, 'rev-parse', 'HEAD');
    const body = {
      schema: 'result.v1',
      spec: SPEC,
      role: packet.role,
      model: packet.model,
      tool: 'acceptance fixture',
      head_sha: head,
      status: 'READY',
      files: [],
      gates: [],
      deviations: [],
      started_at: new Date().toISOString(),
      duration_ms: 1,
    };
    await mkdir(dirname(join(fx.dir, packet.result_path)), { recursive: true });
    await writeFile(join(fx.dir, packet.result_path), JSON.stringify(body));
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: 'fixture-session-1',
        total_cost_usd: cost,
        usage: { input_tokens: 100, output_tokens: 20 },
        result: 'done',
      }),
      stderr: '',
      timedOut: false,
    };
  };
  return { calls, launcher };
}

export function runWith(fx: Fixture, args: string[], launcher: Launcher): Promise<RunOutcome> {
  return runCommand(fx.dir, loadSchemas(join(fx.dir, 'schemas')), args, {
    launcher,
    env: fx.env,
  });
}

export interface Attempt {
  refused: boolean;
  exitCode?: number;
  diagnostic: string;
  blocked?: boolean;
}

export async function attempt(fx: Fixture, args: string[], launcher: Launcher): Promise<Attempt> {
  try {
    const outcome = await runWith(fx, args, launcher);
    return {
      refused: false,
      exitCode: outcome.exitCode,
      diagnostic: outcome.diagnostic ?? '',
      blocked: outcome.blocked,
    };
  } catch (error) {
    return { refused: true, diagnostic: (error as Error).message };
  }
}

/** Armed spec whose implementer session costs `cost` under a factory-low ceiling of `ceiling`. */
export async function blockedFixture(
  ceiling: number,
  cost: number,
): Promise<{ fx: Fixture; calls: LaunchSpec[]; outcome: RunOutcome }> {
  const fx = await fixture(`armed: true\nbudgets:\n  factory:\n    low: ${ceiling}\n`);
  const packet = await armed(fx);
  const { calls, launcher } = fakeLauncher(fx, packet, cost);
  const outcome = await runWith(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
  return { fx, calls, outcome };
}

/** Requests a challenge for `usd`, then signs and submits it to `factory raise`. */
export async function raiseBy(fx: Fixture, usd: number): Promise<Result> {
  const challenge = await cli(fx, ['raise-challenge', SPEC, '--usd', String(usd)]);
  expect(challenge.code).toBe(0);
  return cli(fx, ['raise', SPEC], { input: `${signed(challenge.stdout, fx.privateKey)}\n` });
}

/** Writes a run record into `.factory/runs/SPEC-015/` as SPEC-014 does. */
export async function writeRecord(
  fx: Fixture,
  name: string,
  body: Record<string, unknown>,
): Promise<void> {
  const dir = join(fx.dir, '.factory/runs', SPEC);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), JSON.stringify(body));
}

export function recordName(role: string, hex: string): string {
  return `${'0'.repeat(40)}-20260101T000000Z-${hex}-${role}.json`;
}

export function runBody(role: string, cost: number | null): Record<string, unknown> {
  return {
    schema: 'run-record.v1',
    spec: SPEC,
    role,
    tool: 'claude',
    model: 'fixture-model',
    tip: '0'.repeat(40),
    started_at: '2026-01-01T00:00:00.000Z',
    ended_at: '2026-01-01T00:00:01.000Z',
    exit_status: 0,
    outcome: 'ok',
    failure: null,
    session_id: null,
    input_tokens: null,
    output_tokens: null,
    cost_usd: cost,
    telemetry: false,
    result_exists: true,
    result_valid: true,
  };
}

export async function runFileCount(fx: Fixture): Promise<number> {
  try {
    return (await readdir(join(fx.dir, '.factory/runs', SPEC))).length;
  } catch {
    return 0;
  }
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}
