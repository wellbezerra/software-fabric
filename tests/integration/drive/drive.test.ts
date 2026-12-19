import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { driveCommand } from '../../../src/drive/index.ts';
import { verifyHistory } from '../../../src/ledger/index.ts';
import type { Launcher, LaunchOutcome } from '../../../src/run/types.ts';
import { workflow } from '../../../src/workflow/index.ts';
import {
  branch,
  type Fixture,
  fakeLauncher,
  fakeTransport,
  git,
  makeFixture,
  rejected,
  root,
  schemas,
  spec,
} from './fixture.ts';

let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

const head = () => git(fx.tree, 'rev-parse', 'HEAD');

async function drive(
  args: string[],
  extra: Partial<Parameters<typeof driveCommand>[3]> = {},
  cwd = fx.cwd,
) {
  const out: string[] = [];
  const err: string[] = [];
  const outcome = await driveCommand(cwd, schemas, [spec, ...args], {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: { PATH: process.env.PATH },
    sync: async () => 0,
    ...extra,
  });
  return {
    ...outcome,
    lines: out
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>),
    stderr: err.join('\n'),
  };
}
const steps = (lines: Record<string, unknown>[]) => lines.map((line) => line.step);
const states = () => verifyHistory(fx.tree, spec).events.map((event) => event.to);
const mainStatus = () => git(fx.cwd, 'status', '--porcelain');

it('AC1 stops at the owner gate and writes nothing', async () => {
  fx.approve(true);
  const { calls, launcher } = fakeLauncher();
  const ledger = fx.ledger();
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(0);
  expect(result.lines).toEqual([
    expect.objectContaining({
      step: 'awaiting_owner_approval',
      state_before: 'draft',
      state_after: 'draft',
      exit_code: 0,
    }),
  ]);
  expect(calls).toHaveLength(0);
  expect(fx.ledger()).toBe(ledger);
  expect(existsSync(join(fx.cwd, '.factory'))).toBe(false);
  expect(mainStatus()).toBe('');
  expect(git(fx.cwd, 'branch', '--list', 'spec/*')).toBe('');
});

it('AC1 and AC8 run through the CLI with exit codes', () => {
  fx.approve(true);
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), 'drive', ...args], {
      cwd: fx.cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
  const gate = cli(spec);
  expect(gate.status, gate.stderr).toBe(0);
  expect(JSON.parse(gate.stdout)).toMatchObject({ step: 'awaiting_owner_approval' });
  for (const [args, problem] of [
    [['SPEC-1'], 'expected SPEC-NNN'],
    [[spec, '--rail', 'validator'], 'malformed --rail'],
    [[spec, '--rail', 'planner=claude'], 'unknown role'],
    [[spec, '--rail', 'validator=gemini'], 'unknown rail'],
  ] as const) {
    const bad = cli(...args);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain(problem);
    expect(bad.stdout).toBe('');
  }
});

it('AC8 refuses malformed usage before touching the repository', async () => {
  fx.approve();
  for (const args of [
    ['--rail'],
    ['--rail', 'validator'],
    ['--rail', 'validator=claude', '--rail', 'validator=openai'],
    ['--tool', 'claude'],
  ])
    await expect(drive(args)).rejects.toMatchObject({ exitCode: 2 });
  await expect(
    driveCommand(fx.cwd, schemas, ['nope'], { stdout: () => {}, stderr: () => {} }),
  ).rejects.toMatchObject({ exitCode: 2 });
  expect(existsSync(join(fx.cwd, '.factory'))).toBe(false);
});

it('AC2 creates the spec checkout, then refuses a diverged main ledger', async () => {
  fx.approve();
  const ledger = fx.ledger();
  const mainHead = git(fx.cwd, 'rev-parse', 'HEAD');
  const first = await drive([], { maxSteps: 0 });
  expect(first.exitCode).toBe(1);
  expect(git(fx.tree, 'branch', '--show-current')).toBe(branch);
  expect(readFileSync(join(fx.tree, 'docs/ledger', `${spec}.jsonl`), 'utf8')).toBe(ledger);
  expect(fx.ledger()).toBe(ledger);
  expect(git(fx.cwd, 'rev-parse', 'HEAD')).toBe(mainHead);
  expect(git(fx.cwd, 'branch', '--show-current')).toBe('fixture');
  expect(mainStatus()).toBe('');

  // A second approval history on main shares no prefix with the checkout ledger.
  rmSync(join(fx.cwd, 'docs/ledger', `${spec}.jsonl`));
  await new Promise((resolve) => setTimeout(resolve, 5));
  fx.approve();
  const diverged = fx.ledger();
  const { calls, launcher } = fakeLauncher();
  const refused = await drive([], { launcher });
  expect(refused.exitCode).toBe(1);
  expect(refused.stderr).toContain('not a prefix');
  expect(calls).toHaveLength(0);
  expect(fx.ledger()).toBe(diverged);
});

it('AC3 drives a spec to merged through every role in order', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher();
  const transport = fakeTransport(head);
  const ledger = fx.ledger();
  const result = await drive([], { launcher, transport });
  expect(result.stderr).not.toContain('refused');
  expect(result.exitCode).toBe(0);
  expect(steps(result.lines)).toEqual([
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(result.lines.map((line) => [line.state_before, line.state_after])).toEqual([
    ['approved', 'validating'],
    ['validating', 'reviewing'],
    ['reviewing', 'reviewing'],
    ['reviewing', 'awaiting_merge'],
    ['awaiting_merge', 'merged'],
  ]);
  expect(result.lines.every((line) => line.exit_code === 0)).toBe(true);
  expect(result.lines.map((line) => line.tool)).toEqual([
    'claude',
    'claude',
    'factory',
    'claude',
    'factory',
  ]);
  expect(calls.map((call) => call.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);
  expect(calls.every((call) => call.cwd === fx.tree)).toBe(true);
  expect(states()).toEqual([
    'draft',
    'approved',
    'implementing',
    'validating',
    'reviewing',
    'awaiting_merge',
    'merged',
  ]);
  expect(transport.merge).toHaveBeenCalledOnce();
  expect(transport.verifyIdentity).toHaveBeenCalled();
  expect(fx.ledger()).toBe(ledger);
  expect(mainStatus()).toBe('');

  const again = await drive([], { launcher, transport });
  expect(again.exitCode).toBe(0);
  expect(steps(again.lines)).toEqual(['merged']);
  expect(calls).toHaveLength(3);
});

it('AC4 follows the rail of each role and refuses a non independent model', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher();
  const run = await drive(
    ['--rail', 'implementer=openai', '--rail', 'validator=claude', '--rail', 'pr-reviewer=openai'],
    { launcher, transport: fakeTransport(head) },
  );
  expect(run.exitCode, run.stderr).toBe(0);
  expect(calls.map((call) => call.command)).toEqual(['codex', 'claude', 'codex']);
  expect(run.lines.filter((line) => line.role !== 'orchestrator').map((l) => l.tool)).toEqual([
    'codex',
    'claude',
    'codex',
  ]);
  const model = (call: { args: string[] }, flag: string) => call.args[call.args.indexOf(flag) + 1];
  expect(model(calls[0] as never, '-m')).toBe('gpt-6.2-sol');
  expect(model(calls[1] as never, '--model')).toBe('claude-haiku-5-5');
});

it('AC4 refuses a validator that has the implementer model', async () => {
  const models = join(fx.cwd, 'models.yaml');
  writeFileSync(
    models,
    readFileSync(models, 'utf8').replace(
      'model: gpt-6-luna\n      fallbacks: [gpt-5.4-nano]\n    reviewer',
      'model: claude-sonnet-5-5\n      fallbacks: [gpt-5.4-nano]\n    reviewer',
    ),
  );
  git(fx.cwd, 'add', '-A');
  git(fx.cwd, '-c', 'user.name=F', '-c', 'user.email=f@e.test', 'commit', '-qm', 'models');
  fx.approve();
  const { calls, launcher } = fakeLauncher();
  const refused = await drive(['--rail', 'validator=openai'], { launcher });
  expect(refused.exitCode).toBe(1);
  expect(refused.lines.map((line) => line.step)).toEqual(['implementer', 'validator']);
  expect(refused.stderr).toContain("implementer's model");
  expect(calls.map((call) => call.role)).toEqual(['implementer']);
});

it('AC5 stops on a blocked implementation and does not start another session', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher({
    implementer: (call, packet) => ({
      schema: 'result.v1',
      spec,
      role: 'implementer',
      model: packet.model,
      tool: call.command,
      head_sha: git(call.cwd, 'rev-parse', 'HEAD'),
      started_at: '2026-12-18T10:00:00Z',
      duration_ms: 1,
      status: 'BLOCKED',
      files: [],
      gates: [],
      deviations: [],
      notes: 'cannot proceed',
    }),
  });
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  expect(first.lines).toEqual([
    expect.objectContaining({ step: 'implementer', state_after: 'blocked', exit_code: 1 }),
  ]);
  expect(first.stderr).toContain('blocked');
  const ledger = readFileSync(join(fx.tree, 'docs/ledger', `${spec}.jsonl`), 'utf8');
  const second = await drive([], { launcher });
  expect(second.exitCode).toBe(1);
  expect(second.lines).toEqual([]);
  expect(second.stderr).toContain('blocked');
  expect(calls).toHaveLength(1);
  expect(readFileSync(join(fx.tree, 'docs/ledger', `${spec}.jsonl`), 'utf8')).toBe(ledger);
});

it('AC5 stops on a test-bug block and names it', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher({ validator: rejected });
  const first = await drive([], { launcher, maxSteps: 1 });
  expect(first.exitCode).toBe(1);
  workflow(fx.tree, schemas, 'next', [spec]);
  await launcher({ command: 'claude', args: [], cwd: fx.tree, env: {}, timeoutMs: 1000 });
  workflow(fx.tree, schemas, 'submit', [spec, '--failure', 'test']);
  expect(states().at(-1)).toBe('blocked');
  const stopped = await drive([], { launcher });
  expect(stopped.exitCode).toBe(1);
  expect(stopped.stderr).toContain('test-bug');
  expect(stopped.lines).toEqual([]);
  expect(calls).toHaveLength(2);
});

it('AC5 stops on a budget block and names it', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher({}, 100000);
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  expect(first.lines).toEqual([
    expect.objectContaining({ step: 'implementer', state_after: 'blocked', exit_code: 1 }),
  ]);
  expect(first.stderr).toContain('budget');
  const again = await drive([], { launcher });
  expect(again.exitCode).toBe(1);
  expect(again.stderr).toContain('budget');
  expect(calls).toHaveLength(1);
});

it('AC5 stops when a session changes the ledger', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    const out = await inner.launcher(call);
    writeFileSync(join(call.cwd, 'docs/ledger', `${spec}.jsonl`), '{}\n');
    return out;
  };
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('changed the ledger');
});

it('AC6 stops before the work of a third validation round', async () => {
  fx.approve();
  let reviews = 0;
  const { calls, launcher } = fakeLauncher({
    'pr-reviewer': (call, packet) => {
      reviews++;
      return {
        schema: 'result.v1',
        spec,
        role: 'pr-reviewer',
        model: packet.model,
        tool: call.command,
        head_sha: head(),
        started_at: '2026-12-18T10:00:00Z',
        duration_ms: 1,
        verdict: 'CHANGES_REQUESTED',
        findings: [{ file: 'a.ts', line: 1, severity: 'blocker', problem: 'fix it' }],
        pr: 7,
      };
    },
  });
  const result = await drive([], { launcher, transport: fakeTransport(head) });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('not converging');
  expect(reviews).toBe(2);
  expect(calls.filter((call) => call.role === 'validator')).toHaveLength(2);
  expect(steps(result.lines)).toEqual([
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
  ]);
  expect(calls.filter((call) => call.role === 'implementer')).toHaveLength(2);
  expect(result.stderr).toContain('before the implementer starts');
  expect(states().at(-1)).toBe('implementing');
});

it('AC6 stops before the step after the limit', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher();
  const result = await drive([], { launcher, transport: fakeTransport(head), maxSteps: 3 });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('not converging');
  expect(steps(result.lines)).toEqual(['implementer', 'validator', 'publish']);
  expect(calls).toHaveLength(2);
});

it('AC7 submits a saved result without a new session and keeps the ledger free of duplicates', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    throw new Error('interrupted');
  };
  const interrupted = await drive([], { launcher: crashing });
  expect(interrupted.exitCode).toBe(1);
  expect(states().at(-1)).toBe('implementing');

  const { calls, launcher } = fakeLauncher();
  const resumed = await drive([], { launcher, transport: fakeTransport(head) });
  expect(resumed.exitCode, resumed.stderr).toBe(0);
  expect(resumed.lines[0]).toMatchObject({ step: 'implementer', resumed: true, exit_code: 0 });
  expect(calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
  const events = verifyHistory(fx.tree, spec).events;
  const edges = events.map((event) => `${event.from}>${event.to}`);
  expect(new Set(edges).size).toBe(edges.length);
  expect(events.map((event) => event.to)).toEqual([
    'draft',
    'approved',
    'implementing',
    'validating',
    'reviewing',
    'awaiting_merge',
    'merged',
  ]);
});

it('uses the spec checkout as the session directory and still enforces the write policy', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    writeFileSync(join(call.cwd, 'stray.txt'), 'x\n');
    return inner.launcher(call);
  };
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('changes outside the packet writes: stray.txt');
  expect(inner.calls[0]?.cwd).toBe(fx.tree);
  expect(existsSync(join(fx.tree, '.factory/results', spec))).toBe(true);
  expect(states().at(-1)).toBe('implementing');
});

const tamper = (act: (cwd: string) => void, outcome: Partial<LaunchOutcome> = {}): Launcher => {
  const inner = fakeLauncher();
  return async (call) => {
    const done = await inner.launcher(call);
    act(call.cwd);
    return { ...done, ...outcome };
  };
};
const only = (dir: string, suffix = '') => {
  const name = readdirSync(dir).find((file) => file.endsWith(suffix));
  return join(dir, name ?? '');
};

it('fails a session that rewrites the run records of the spec checkout', async () => {
  fx.approve();
  const launcher = tamper((cwd) =>
    writeFileSync(only(join(cwd, '.factory/runs', spec), '.settings.json'), '{}\n'),
  );
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('changes outside the packet writes');
  expect(result.stderr).toContain('.factory/runs/SPEC-009/');
  expect(states().at(-1)).toBe('implementing');
});

it('fails a session that edits its packet or another result', async () => {
  fx.approve();
  const launcher = tamper((cwd) => {
    const file = only(join(cwd, '.factory/packets', spec), '.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('implementer', 'validator'));
    writeFileSync(join(cwd, '.factory/results', spec, 'other.json'), '{}\n');
  });
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('.factory/packets/SPEC-009/');
  expect(result.stderr).toContain('.factory/results/SPEC-009/other.json');
});

it.each([
  ['a non-zero exit', { exitCode: 1 }],
  ['a timeout', { exitCode: null, timedOut: true }],
])('restores the ledger bytes after a ledger append and %s', async (_name, outcome) => {
  fx.approve();
  const file = join(fx.tree, 'docs/ledger', `${spec}.jsonl`);
  let original = '';
  const launcher = tamper((cwd) => {
    original = readFileSync(file, 'utf8');
    writeFileSync(join(cwd, 'docs/ledger', `${spec}.jsonl`), `${original}{}\n`);
  }, outcome);
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(`docs/ledger/${spec}.jsonl`);
  expect(readFileSync(file, 'utf8')).toBe(original);
  expect(verifyHistory(fx.tree, spec).events).toHaveLength(3);
});

it('refuses to submit a saved result from a dirty spec checkout', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    writeFileSync(join(call.cwd, 'stray.txt'), 'x\n');
    throw new Error('interrupted');
  };
  await drive([], { launcher: crashing });
  const { calls, launcher } = fakeLauncher();
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('uncommitted, untracked or ignored');
  expect(calls).toHaveLength(0);
  expect(states().at(-1)).toBe('implementing');
});

it('restores the ledger when the launcher rejects after tampering', async () => {
  fx.approve();
  const file = join(fx.tree, 'docs/ledger', `${spec}.jsonl`);
  let original = '';
  const launcher: Launcher = async (call) => {
    original = readFileSync(file, 'utf8');
    writeFileSync(join(call.cwd, 'docs/ledger', `${spec}.jsonl`), `${original}{}\n`);
    throw new Error('launcher crashed');
  };
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('launcher crashed');
  expect(readFileSync(file, 'utf8')).toBe(original);
});

it.each([
  ['a rewritten factory file', '.factory/stray.txt'],
  ['an ignored file outside .factory', 'ignored.log'],
])('refuses to resume a saved result after %s', async (_name, stray) => {
  fx.approve();
  writeFileSync(join(fx.cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n*.log\n');
  git(fx.cwd, 'add', '-A');
  git(fx.cwd, '-c', 'user.name=F', '-c', 'user.email=f@e.test', 'commit', '-qm', 'ignore');
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    writeFileSync(join(call.cwd, stray), 'x\n');
    return inner.launcher(call);
  };
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('refusing to submit the saved result');
  expect(again.calls).toHaveLength(0);
  expect(states().at(-1)).toBe('implementing');
});

it.each([
  ['a timeout', { exitCode: null, timedOut: true }],
  ['a non-zero exit', { exitCode: 1 }],
])('resumes a saved result after %s without violations', async (_name, outcome) => {
  fx.approve();
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => ({ ...(await inner.launcher(call)), ...outcome });
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher, transport: fakeTransport(head) });
  expect(result.exitCode, result.stderr).toBe(0);
  expect(result.lines[0]).toMatchObject({ step: 'implementer', resumed: true });
  expect(again.calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
});
