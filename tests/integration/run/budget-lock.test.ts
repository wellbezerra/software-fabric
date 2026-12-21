import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { budgetReport } from '../../../src/budget/index.ts';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import type { Launcher, LaunchOutcome } from '../../../src/run/types.ts';
import { workflow } from '../../../src/workflow/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemas = loadSchemas(join(root, 'schemas'));
const spec = 'SPEC-009';
const issue = 12;
let cwd: string;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}
function approveAndNext() {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  const { tip } = verifyHistory(cwd, spec);
  transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
  return workflow(cwd, schemas, 'next', [spec]).data as {
    role: string;
    model: string;
    result_path: string;
  };
}
const okOutput = JSON.stringify({
  type: 'result',
  is_error: false,
  session_id: 'session-1',
  total_cost_usd: 0.42,
  usage: { input_tokens: 100, output_tokens: 50 },
});
function fake(
  packet: { model: string; role: string; result_path: string },
  opts: { result?: string | null; outcome?: Partial<LaunchOutcome> } = {},
) {
  const result =
    opts.result === undefined
      ? JSON.stringify({
          schema: 'result.v1',
          spec,
          role: packet.role,
          model: packet.model,
          tool: 'claude',
          head_sha: git('rev-parse', 'HEAD'),
          started_at: '2026-12-18T10:00:00Z',
          duration_ms: 1,
          status: 'READY',
          files: [],
          gates: [{ name: 'gate:fast', status: 'pass' }],
          deviations: [],
        })
      : opts.result;
  const calls: unknown[] = [];
  const launcher: Launcher = async (call) => {
    calls.push(call);
    if (result !== null) {
      mkdirSync(join(cwd, packet.result_path, '..'), { recursive: true });
      writeFileSync(join(cwd, packet.result_path), result);
    }
    return { exitCode: 0, stdout: okOutput, stderr: '', timedOut: false, ...opts.outcome };
  };
  return { calls, launcher };
}
const env = () => ({ PATH: process.env.PATH });
const args = () => ['implementer', spec, '--tool', 'claude'];

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'factory-run-budget-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ])
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  cpSync(join(root, 'skills'), join(cwd, 'skills'), { recursive: true });
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  git('init', '-q', '-b', 'fixture');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=f@example.test', 'commit', '-qm', 'fixture');
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function runRecords(): { name: string; cost_usd: number | null }[] {
  const dir = join(cwd, '.factory/runs', spec);
  return readdirSync(dir)
    .filter((name) => /-implementer\.json$/.test(name))
    .sort()
    .map((name) => ({ name, ...JSON.parse(readFileSync(join(dir, name), 'utf8')) }));
}
function spend() {
  return budgetReport(cwd, schemas, spec);
}

it('charges a timed-out run the default estimate and a configured one', async () => {
  const packet = approveAndNext();
  const timedOut = { exitCode: null, stdout: '', timedOut: true };
  const first = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: null, outcome: timedOut }),
    env: env(),
  });
  expect(first.exitCode).toBe(1);
  expect(runRecords().map((r) => r.cost_usd)).toEqual([null]);
  expect(spend()).toMatchObject({ measured_usd: 0, estimated_usd: 1, spend_usd: 1 });
  expect(spend().estimated_runs).toBe(1);

  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\nbudget:\n  unmeasured_run_usd: 2.5\n');
  expect(spend()).toMatchObject({ estimated_usd: 2.5, spend_usd: 2.5 });
  await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: null, outcome: { stdout: 'not json' } }),
    env: env(),
  });
  expect(spend()).toMatchObject({ estimated_runs: 2, estimated_usd: 5, spend_usd: 5 });
});

it('charges an unreadable or invalid record in the run directory', async () => {
  const packet = approveAndNext();
  const dir = join(cwd, '.factory/runs', spec);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a-implementer.json'), '{ not json');
  writeFileSync(join(dir, 'b-implementer.json'), JSON.stringify({ schema: 'other', cost_usd: 0 }));
  expect(spend()).toMatchObject({ estimated_runs: 2, spend_usd: 2 });
  await runCommand(cwd, schemas, args(), { ...fake(packet), env: env() });
  expect(spend()).toMatchObject({ measured_usd: 0.42, estimated_usd: 2, spend_usd: 2.42 });
});

it('refuses a second concurrent run for the same spec and frees the lock afterwards', async () => {
  const packet = approveAndNext();
  const lock = join(cwd, '.factory/locks', `${spec}.lock`);
  let release: () => void = () => undefined;
  let started: () => void = () => undefined;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inner = fake(packet);
  const holding: Launcher = async (call) => {
    started();
    await gate;
    return inner.launcher(call);
  };
  const first = runCommand(cwd, schemas, args(), { launcher: holding, env: env() });
  await running;
  expect(JSON.parse(readFileSync(lock, 'utf8'))).toMatchObject({ pid: process.pid });
  const second = fake(packet);
  await expect(
    runCommand(cwd, schemas, args(), { launcher: second.launcher, env: env() }),
  ).rejects.toMatchObject({ exitCode: 1, message: expect.stringContaining(`${spec}.lock`) });
  expect(second.calls).toHaveLength(0);
  release();
  expect((await first).exitCode).toBe(0);
  expect(existsSync(lock)).toBe(false);
  expect((await runCommand(cwd, schemas, args(), { ...fake(packet), env: env() })).exitCode).toBe(
    0,
  );
});

it('reclaims a stale lock and releases the lock when the budget refuses', async () => {
  const packet = approveAndNext();
  const lock = join(cwd, '.factory/locks', `${spec}.lock`);
  mkdirSync(join(cwd, '.factory/locks'), { recursive: true });
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(lock, JSON.stringify({ pid: dead, started_at: '2026-01-01T00:00:00Z' }));
  const { calls, launcher } = fake(packet);
  expect((await runCommand(cwd, schemas, args(), { launcher, env: env() })).exitCode).toBe(0);
  expect(calls).toHaveLength(1);
  expect(existsSync(lock)).toBe(false);

  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\nbudget:\n  unmeasured_run_usd: 1000\n');
  const dir = join(cwd, '.factory/runs', spec);
  writeFileSync(join(dir, 'a-implementer.json'), '{');
  await expect(runCommand(cwd, schemas, args(), { launcher, env: env() })).rejects.toThrow(
    /budget exhausted/,
  );
  expect(existsSync(lock)).toBe(false);
});

it('retries an existing record name with a fresh suffix and keeps every cost', async () => {
  const packet = approveAndNext();
  const dir = join(cwd, '.factory/runs', spec);
  const suffixes = ['aaaa', 'aaaa', 'bbbb'];
  const inner = fake(packet);
  const colliding: Launcher = async (call) => {
    const settings = readdirSync(dir).find((n) => n.endsWith('.settings.json')) as string;
    const taken = settings.replace('.settings.json', '.json');
    writeFileSync(join(dir, taken), JSON.stringify({ schema: 'run-record.v1', cost_usd: 0.5 }));
    return inner.launcher(call);
  };
  const out = await runCommand(cwd, schemas, args(), {
    launcher: colliding,
    env: env(),
    suffix: () => suffixes.shift() ?? 'cccc',
  });
  expect(out.exitCode).toBe(0);
  const names = runRecords().map((r) => r.name);
  expect(names).toHaveLength(2);
  expect(names.some((n) => n.includes('-bbbb-implementer'))).toBe(true);
  expect(spend()).toMatchObject({ measured_usd: 0.92, estimated_runs: 0, spend_usd: 0.92 });
});

it('fails loudly with the record when every name is taken', async () => {
  const packet = approveAndNext();
  const dir = join(cwd, '.factory/runs', spec);
  const inner = fake(packet);
  const colliding: Launcher = async (call) => {
    const settings = readdirSync(dir).find((n) => n.endsWith('.settings.json')) as string;
    writeFileSync(
      join(dir, settings.replace('.settings.json', '.json')),
      JSON.stringify({ schema: 'run-record.v1', cost_usd: 0.1 }),
    );
    return inner.launcher(call);
  };
  const error = await runCommand(cwd, schemas, args(), {
    launcher: colliding,
    env: env(),
    suffix: () => 'aaaa',
  }).catch((e: Error) => e);
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toMatch(/cannot write the run record/);
  expect((error as Error).message).toContain('"cost_usd": 0.42');
  expect(existsSync(join(cwd, '.factory/locks', `${spec}.lock`))).toBe(false);
});

it('warns about estimated spend at the budget check, before the session', async () => {
  const packet = approveAndNext();
  const dir = join(cwd, '.factory/runs', spec);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a-implementer.json'), '{');
  const warnings: string[] = [];
  const inner = fake(packet);
  const order: string[] = [];
  await runCommand(cwd, schemas, args(), {
    launcher: async (call) => {
      order.push(`session after ${warnings.length} warning`);
      return inner.launcher(call);
    },
    env: env(),
    warn: (text) => warnings.push(text),
  });
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/1 run\(s\).*\$1 each, \$1 estimated/);
  expect(order).toEqual(['session after 1 warning']);
  rmSync(join(dir, 'a-implementer.json'));
  const quiet: string[] = [];
  await runCommand(cwd, schemas, args(), {
    ...fake(packet),
    env: env(),
    warn: (t) => quiet.push(t),
  });
  expect(quiet).toEqual([]);
});
