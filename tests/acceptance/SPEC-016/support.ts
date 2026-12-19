import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import type {
  Launcher,
  LaunchOutcome,
  LaunchSpec,
  RunOutcome,
  RunRecord,
  TraceExporter,
} from '../../../src/run/types.ts';

const execFileAsync = promisify(execFile);
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const factoryScript = join(repo, 'scripts/factory.ts');

export const SPEC = 'SPEC-016';
const SLUG = 'codex-adapter';
export const DRAFT = `docs/specs/${SPEC}-${SLUG}.md`;
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
/** The openai implementer model in models.yaml. */
export const MODEL = 'gpt-6.2-sol';
export const INGEST_VALUE = 'launcher-supplied-value-123';
const cases: string[] = [];

export interface Fixture {
  dir: string;
  trustDir: string;
  guardBin: string;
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

export interface Edit {
  path: string;
  commit: boolean;
}

export interface CodexScript {
  stdout?: string;
  exitCode?: number | null;
  stderr?: string;
  timedOut?: boolean;
  spawnError?: string;
  result?: 'valid' | 'none';
  edits?: Edit[];
}

export interface Attempt {
  refused: boolean;
  exitCode?: number;
  diagnostic: string;
  outcome?: RunOutcome;
}

export interface Usage {
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
}

/** The last turn of the default stream: input 1000 (400 cached), output 200. */
export const LAST_USAGE: Usage = {
  input_tokens: 1000,
  cached_input_tokens: 400,
  output_tokens: 200,
};

export function findOnPath(name: string): string {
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

/** A fixture repository with a draft spec, committed. The PATH holds only git. */
export async function fixture(factoryYaml = 'armed: true\n'): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec016-'));
  const trustDir = await mkdtemp(join(tmpdir(), 'factory-spec016-trust-'));
  const guardBin = await mkdtemp(join(tmpdir(), 'factory-spec016-bin-'));
  cases.push(dir, trustDir, guardBin);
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
  const publicPath = join(trustDir, 'owner-public.pem');
  await writeFile(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.name', 'Acceptance Fixture');
  await git(dir, 'config', 'user.email', 'fixture@example.invalid');
  const fx: Fixture = {
    dir,
    trustDir,
    guardBin,
    env: { HOME: process.env.HOME ?? '', PATH: guardBin, FACTORY_OWNER_PUBLIC_KEY: publicPath },
    signer: privateKey,
  };
  const created = await cli(fx, [
    'new',
    SPEC,
    SLUG,
    '--title',
    'Run an assignment headless with Codex',
    '--milestone',
    'M3',
    '--issue',
    '20',
  ]);
  if (created.code !== 0) throw new Error(`factory new failed: ${created.stderr}`);
  let draft = await readFile(join(dir, DRAFT), 'utf8');
  draft = draft.replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `src/**`, `README.md`\n\n## Non-goals',
  );
  draft = draft.replace(
    '{{Files, commands and schemas this spec adds or changes.}}',
    'The Codex launcher.',
  );
  await writeFile(join(dir, DRAFT), draft);
  await writeFile(join(dir, 'src/placeholder.txt'), 'fixture\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'test: create codex fixture');
  return fx;
}

/** Owner approval: the challenge bytes signed with the fixture key, then `factory approve`. */
export async function approve(fx: Fixture): Promise<void> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  expect(challenge.code).toBe(0);
  const bytes = Buffer.from(challenge.stdout);
  const token = `${bytes.toString('base64url')}.${sign(null, bytes, fx.signer).toString('base64url')}`;
  const approved = await new Promise<{ code: number }>((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, 'approve', SPEC], {
      cwd: fx.dir,
      env: fx.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1 }));
    child.stdin.end(`${token}\n`);
  });
  expect(approved.code).toBe(0);
}

/** The stored packet for the current tip, for the given rail. */
export async function packetFor(fx: Fixture, rail: 'claude' | 'openai'): Promise<Packet> {
  const out = await cli(fx, ['next', SPEC, '--rail', rail]);
  expect(out.code).toBe(0);
  return JSON.parse(out.stdout) as Packet;
}

/** An approved fixture with the packet for `rail` issued. */
export async function armedPacket(
  rail: 'claude' | 'openai',
  factoryYaml?: string,
): Promise<{ fx: Fixture; packet: Packet }> {
  const fx = await fixture(factoryYaml);
  await approve(fx);
  return { fx, packet: await packetFor(fx, rail) };
}

/** Codex JSONL: one thread.started, then one turn.completed per turn. */
export function codexStream(turns: Usage[], thread = 't1'): string {
  const events: unknown[] = [{ type: 'thread.started', thread_id: thread }];
  for (const usage of turns) events.push({ type: 'turn.completed', usage });
  return events.map((event) => JSON.stringify(event)).join('\n');
}

export function valueAfter(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

async function applyEdit(cwd: string, edit: Edit): Promise<void> {
  const file = join(cwd, edit.path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${edit.path}\n`);
  if (edit.commit) {
    await git(cwd, 'add', edit.path);
    await git(cwd, 'commit', '-qm', `test: change ${edit.path}`);
  }
}

/**
 * A fake Codex session. It applies the edits inside the worktree it is started in, then writes
 * a valid result file into the main checkout. It never starts a real process.
 */
export function fakeCodex(fx: Fixture, packet: Packet, script: CodexScript = {}) {
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (spec) => {
    calls.push(spec);
    for (const edit of script.edits ?? []) await applyEdit(spec.cwd, edit);
    if ((script.result ?? 'valid') === 'valid') {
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
    }
    const outcome: LaunchOutcome = {
      exitCode: script.exitCode === undefined ? 0 : script.exitCode,
      stdout: script.stdout ?? codexStream([LAST_USAGE]),
      stderr: script.stderr ?? '',
      timedOut: script.timedOut ?? false,
    };
    if (script.spawnError) outcome.spawnError = script.spawnError;
    return outcome;
  };
  return { calls, launcher };
}

export function runWith(
  fx: Fixture,
  args: string[],
  launcher: Launcher,
  options: { env?: Record<string, string>; exporter?: TraceExporter } = {},
): Promise<RunOutcome> {
  return runCommand(fx.dir, loadSchemas(join(fx.dir, 'schemas')), args, {
    launcher,
    env: { ...fx.env, ...options.env },
    ...(options.exporter ? { exporter: options.exporter } : {}),
  });
}

/** Runs and reports a refusal (a throw) apart from an outcome, so both shapes can be asserted. */
export async function attempt(
  fx: Fixture,
  args: string[],
  launcher: Launcher,
  options: { env?: Record<string, string>; exporter?: TraceExporter } = {},
): Promise<Attempt> {
  try {
    const outcome = await runWith(fx, args, launcher, options);
    return {
      refused: false,
      exitCode: outcome.exitCode,
      diagnostic: outcome.diagnostic ?? '',
      outcome,
    };
  } catch (error) {
    return { refused: true, diagnostic: (error as Error).message };
  }
}

export async function records(fx: Fixture): Promise<RunRecord[]> {
  const dir = join(fx.dir, '.factory/runs', SPEC);
  const names = (await readdir(dir).catch(() => [] as string[])).filter(
    (n) => n.endsWith('.json') && !n.endsWith('.settings.json'),
  );
  return Promise.all(
    names.map(async (n) => JSON.parse(await readFile(join(dir, n), 'utf8')) as RunRecord),
  );
}

/** Every byte the run persisted under `.factory/runs/SPEC-016`, concatenated. */
export async function persistedText(fx: Fixture): Promise<string> {
  const dir = join(fx.dir, '.factory/runs', SPEC);
  const names = await readdir(dir).catch(() => [] as string[]);
  const texts = await Promise.all(names.map((n) => readFile(join(dir, n), 'utf8')));
  return texts.join('\n');
}

export async function ledgerText(fx: Fixture): Promise<string> {
  return readFile(join(fx.dir, LEDGER), 'utf8');
}

export interface Collector {
  url: string;
  requests: { path: string; authorization: string | undefined; body: string }[];
  close(): Promise<void>;
}

/** A loopback stub collector that answers every request with `status`. */
export async function startCollector(status: number): Promise<Collector> {
  const requests: Collector['requests'] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8').on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      requests.push({
        path: req.url ?? '',
        authorization: req.headers.authorization,
        body,
      });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/otel`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Writes the ingest value to a file outside the repository and returns its path. */
export async function ingestFile(fx: Fixture): Promise<string> {
  const path = join(fx.trustDir, 'langwatch-ingest');
  await writeFile(path, `${INGEST_VALUE}\n`);
  return path;
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}
