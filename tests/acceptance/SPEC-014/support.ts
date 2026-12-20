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
import type {
  ClaudeSettings,
  Launcher,
  LaunchOutcome,
  LaunchSpec,
  RunOutcome,
  RunRecord,
} from '../../../src/run/types.ts';

const execFileAsync = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const factoryScript = join(repo, 'scripts/factory.ts');
const headersScript = join(repo, 'scripts/otel-headers.ts');
const SPEC = 'SPEC-014';
const DRAFT = 'docs/specs/SPEC-014-factory-run.md';
const LEDGER = 'docs/ledger/SPEC-014.jsonl';
const ENDPOINT = 'https://langwatch.example.invalid/api/otel';
const OTHER_ENDPOINT = 'https://other.example.invalid/api/otel';
const INGEST_VALUE = 'launcher-supplied-value-123';
const HOUR_MS = 3_600_000;
const cases: string[] = [];

interface Fixture {
  dir: string;
  keyDir: string;
  guardBin: string;
  env: Record<string, string>;
  privateKey: KeyObject;
}

interface Assignment {
  spec: string;
  role: string;
  model: string;
  base_sha: string;
  result_path: string;
  writes: string[];
  reads: string[];
}

interface Script {
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  spawnError?: string;
  result?: 'valid' | 'invalid' | 'none';
}

interface Attempt {
  refused: boolean;
  exitCode?: number;
  diagnostic: string;
  data?: RunRecord;
}

function findOnPath(name: string): string {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error(`${name} not found on PATH`);
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

async function cli(
  fx: Fixture,
  args: string[],
  options: { env?: Record<string, string>; input?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd: fx.dir,
      env: { ...fx.env, ...options.env },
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

function tokenFor(challengeOutput: string, privateKey: KeyObject): string {
  const bytes = Buffer.from(challengeOutput.replace(/\n$/, ''));
  return `${bytes.toString('base64url')}.${sign(null, bytes, privateKey).toString('base64url')}`;
}

// The PATH holds only git, so no factory command can reach a real `claude` binary.
async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec014-'));
  const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec014-kdir-'));
  const guardBin = await mkdtemp(join(tmpdir(), 'factory-spec014-bin-'));
  cases.push(dir, keyDir, guardBin);
  await symlink(findOnPath('git'), join(guardBin, 'git'));
  await mkdir(join(dir, 'docs/specs'), { recursive: true });
  await mkdir(join(dir, 'schemas'), { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(
    join(dir, 'docs/specs/TEMPLATE.md'),
    await readFile(join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await writeFile(join(dir, 'models.yaml'), await readFile(join(repo, 'models.yaml')));
  for (const name of (await readdir(join(repo, 'schemas'))).filter((n) => n.endsWith('.json'))) {
    await writeFile(join(dir, 'schemas', name), await readFile(join(repo, 'schemas', name)));
  }
  await cp(join(repo, 'skills'), join(dir, 'skills'), { recursive: true });
  await writeFile(join(dir, 'factory.yaml'), 'armed: true\n');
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
    'factory-run',
    '--title',
    'Run an assignment headless',
    '--milestone',
    'M3',
    '--issue',
    '18',
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  let draft = await readFile(join(dir, DRAFT), 'utf8');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`, `README.md`\n\n## Non-goals',
  );
  draft = draft.replace(
    '{{Files, commands and schemas this spec adds or changes.}}',
    'The headless run command.',
  );
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create run fixture');
  return fx;
}

async function approve(fx: Fixture): Promise<void> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  expect(challenge.code).toBe(0);
  const approved = await cli(fx, ['approve', SPEC], {
    input: `${tokenFor(challenge.stdout, fx.privateKey)}\n`,
  });
  expect(approved.code).toBe(0);
}

async function assign(fx: Fixture): Promise<Assignment> {
  const out = await cli(fx, ['next', SPEC, '--rail', 'claude']);
  expect(out.code).toBe(0);
  return JSON.parse(out.stdout) as Assignment;
}

async function armedAssignment(): Promise<{ fx: Fixture; packet: Assignment }> {
  const fx = await fixture();
  await approve(fx);
  const packet = await assign(fx);
  return { fx, packet };
}

function claudeJson(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: 'fixture-session-1',
    total_cost_usd: 0.0123,
    usage: { input_tokens: 100, output_tokens: 20 },
    result: 'done',
    ...extra,
  });
}

// Stands in for the Claude Code session: writes the result file into the main checkout.
function fakeLauncher(fx: Fixture, packet: Assignment, script: Script = {}) {
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (spec) => {
    calls.push(spec);
    const mode = script.result ?? 'valid';
    if (mode !== 'none') {
      const head = await git(spec.cwd, 'rev-parse', 'HEAD');
      const body =
        mode === 'valid'
          ? {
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
            }
          : { schema: 'result.v1', spec: SPEC, status: 'MAYBE' };
      await mkdir(dirname(join(fx.dir, packet.result_path)), { recursive: true });
      await writeFile(join(fx.dir, packet.result_path), JSON.stringify(body));
    }
    const outcome: LaunchOutcome = {
      exitCode: script.exitCode === undefined ? 0 : script.exitCode,
      stdout: script.stdout ?? claudeJson(),
      stderr: script.stderr ?? '',
      timedOut: script.timedOut ?? false,
    };
    if (script.spawnError) outcome.spawnError = script.spawnError;
    return outcome;
  };
  return { calls, launcher };
}

function runWith(
  fx: Fixture,
  args: string[],
  launcher: Launcher,
  extra: Record<string, string> = {},
) {
  return runCommand(fx.dir, loadSchemas(join(fx.dir, 'schemas')), args, {
    launcher,
    env: { ...fx.env, ...extra },
  });
}

async function attempt(
  fx: Fixture,
  args: string[],
  launcher: Launcher,
  extra: Record<string, string> = {},
): Promise<Attempt> {
  try {
    const outcome: RunOutcome = await runWith(fx, args, launcher, extra);
    return {
      refused: false,
      exitCode: outcome.exitCode,
      diagnostic: outcome.diagnostic ?? '',
      data: outcome.data,
    };
  } catch (error) {
    return { refused: true, diagnostic: (error as Error).message };
  }
}

async function runFiles(fx: Fixture, suffix: string): Promise<string[]> {
  try {
    const names = await readdir(join(fx.dir, '.factory/runs', SPEC));
    return names.filter((n) => n.endsWith(suffix));
  } catch {
    return [];
  }
}

async function records(fx: Fixture): Promise<RunRecord[]> {
  const dir = join(fx.dir, '.factory/runs', SPEC);
  const names = (await runFiles(fx, '.json')).filter((n) => !n.endsWith('.settings.json'));
  return Promise.all(
    names.map(async (n) => JSON.parse(await readFile(join(dir, n), 'utf8')) as RunRecord),
  );
}

async function settingsOf(fx: Fixture): Promise<{ path: string; data: ClaudeSettings }> {
  const [name] = await runFiles(fx, '.settings.json');
  const path = join(fx.dir, '.factory/runs', SPEC, String(name));
  return { path, data: JSON.parse(await readFile(path, 'utf8')) as ClaudeSettings };
}

async function mainState(fx: Fixture) {
  return {
    head: await git(fx.dir, 'rev-parse', 'HEAD'),
    status: await git(fx.dir, 'status', '--porcelain'),
  };
}

function resourceAttributes(value: string | undefined): Record<string, string> {
  const pairs = (value ?? '').split(',').filter(Boolean);
  return Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf('=');
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

export type { Assignment, Attempt, Fixture, Script };
export {
  approve,
  armedAssignment,
  assign,
  attempt,
  cases,
  claudeJson,
  cli,
  DRAFT,
  ENDPOINT,
  execFileAsync,
  factoryScript,
  fakeLauncher,
  findOnPath,
  fixture,
  git,
  HOUR_MS,
  headersScript,
  INGEST_VALUE,
  LEDGER,
  mainState,
  OTHER_ENDPOINT,
  records,
  repo,
  resourceAttributes,
  runFiles,
  runWith,
  SPEC,
  settingsOf,
  tokenFor,
};
