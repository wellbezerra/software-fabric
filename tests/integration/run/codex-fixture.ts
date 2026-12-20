import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';
import type { Launcher, LaunchOutcome, LaunchSpec } from '../../../src/run/types.ts';
import { workflow } from '../../../src/workflow/index.ts';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const schemas = loadSchemas(join(root, 'schemas'));
export const spec = 'SPEC-009';
export const issue = 12;
export const endpoint = 'https://lw.example.test/api/otel';
export const ingest = 'launcher-supplied-value-123';

export interface Packet {
  role: string;
  model: string;
  rail: string;
  base_sha: string;
  result_path: string;
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

export function gitCommit(dir: string, message = 'work') {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qm', message);
}

export interface Fixture {
  cwd: string;
  keyFile: string;
  tree: string;
  ledger(): string;
  /** Approves the spec and issues the next packet on the given rail. */
  assign(rail: 'claude' | 'openai', budget?: string): Packet;
  cleanup(): void;
}

export function makeFixture(): Fixture {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-codex-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ])
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  cpSync(join(root, 'skills'), join(cwd, 'skills'), { recursive: true });
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
  writeFileSync(
    join(cwd, '.gitignore'),
    '/.factory/\n/docs/ledger/\n/docs/checkpoints/\nignored.out\n',
  );
  git(cwd, 'init', '-q', '-b', 'fixture');
  gitCommit(cwd, 'fixture');
  const keyFile = join(cwd, 'outside-key');
  writeFileSync(keyFile, `${ingest}\n`);
  return {
    cwd,
    keyFile,
    tree: join(cwd, '.factory/worktrees', spec),
    ledger: () => readFileSync(join(cwd, 'docs/ledger', `${spec}.jsonl`), 'utf8'),
    assign(rail, budget) {
      if (budget !== undefined) {
        const file = join(cwd, 'docs/specs/SPEC-009-workflow-cli.md');
        writeFileSync(
          file,
          readFileSync(file, 'utf8').replace(/^budget: .*$/m, `budget: ${budget}`),
        );
        gitCommit(cwd, 'budget');
      }
      transition(cwd, { spec, issue, prev: null, to: 'draft' });
      const { tip } = verifyHistory(cwd, spec);
      transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
      return workflow(cwd, schemas, 'next', [spec, '--rail', rail]).data as Packet;
    },
    cleanup: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

export function codexStream(
  usage = { input: 1000, cached: 400, output: 200 },
  thread = 'thread-1',
) {
  return [
    JSON.stringify({ type: 'thread.started', thread_id: thread }),
    'not json',
    JSON.stringify({ type: 'turn.started' }),
    JSON.stringify({
      type: 'turn.completed',
      usage: {
        input_tokens: usage.input,
        cached_input_tokens: usage.cached,
        output_tokens: usage.output,
      },
    }),
  ].join('\n');
}

export function validResult(cwd: string, packet: Packet, tool: string) {
  return JSON.stringify({
    schema: 'result.v1',
    spec,
    role: packet.role,
    model: packet.model,
    tool,
    head_sha: git(cwd, 'rev-parse', 'HEAD'),
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1,
    status: 'READY',
    files: [],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  });
}

export interface FakeOptions {
  tool?: 'claude' | 'codex';
  stdout?: string;
  outcome?: Partial<LaunchOutcome>;
  result?: string | null;
  /** Runs inside the worktree before the launcher returns. */
  act?: (tree: string) => void;
}

export function fake(fx: Fixture, packet: Packet, opts: FakeOptions = {}) {
  const tool = opts.tool ?? 'codex';
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (call) => {
    calls.push(call);
    opts.act?.(call.cwd);
    const result = opts.result === undefined ? validResult(call.cwd, packet, tool) : opts.result;
    if (result !== null) {
      mkdirSync(join(fx.cwd, packet.result_path, '..'), { recursive: true });
      writeFileSync(join(fx.cwd, packet.result_path), result);
    }
    const stdout =
      opts.stdout ??
      (tool === 'codex'
        ? codexStream()
        : JSON.stringify({ type: 'result', is_error: false, session_id: 's1', total_cost_usd: 0 }));
    return { exitCode: 0, stdout, stderr: '', timedOut: false, ...opts.outcome };
  };
  return { calls, launcher };
}
