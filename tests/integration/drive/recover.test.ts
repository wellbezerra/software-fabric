import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { verifyHistory } from '../../../src/ledger/index.ts';
import {
  commitAll,
  type Fixture,
  fakeLauncher,
  fakeTransport,
  git,
  makeFixture,
  rejected,
  runDrive,
  spec,
} from './fixture.ts';

let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

const head = () => git(fx.tree, 'rev-parse', 'HEAD');
const drive = (args: string[], extra: Parameters<typeof runDrive>[2] = {}) =>
  runDrive(fx.cwd, args, extra);
const events = () => verifyHistory(fx.tree, spec).events;

/** Keeps the earlier haiku validator, which differs from tiers.large whatever Opus model ships. */
function useHaikuValidator() {
  const file = join(fx.cwd, 'models.yaml');
  writeFileSync(
    file,
    readFileSync(file, 'utf8')
      .replace(/(validator:\n {6}model: )claude-opus-5-5/, '$1claude-haiku-5-5')
      .replace(/(pr-reviewer:\n {6}model: )claude-opus-5-5/, '$1claude-haiku-5-5'),
  );
  commitAll(fx.cwd, 'models');
}

/** The refusal needs a validator equal to tiers.large, which the repository no longer ships. */
function useLargeValidator() {
  const file = join(fx.cwd, 'models.yaml');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      /(validator:\n {6}model: )claude-opus-5-5/,
      '$1claude-opus-5-6',
    ),
  );
  commitAll(fx.cwd, 'models');
}

async function blockedByValidation() {
  fx.approve();
  const first = fakeLauncher({ validator: rejected });
  const run = await drive([], { launcher: first.launcher });
  expect(run.exitCode).toBe(1);
  expect(events().at(-1)?.to).toBe('blocked');
  return first.calls.length;
}

it('AC6 recovers with --recover test and continues to merged', async () => {
  const before = await blockedByValidation();
  const { calls, launcher } = fakeLauncher();
  const run = await drive(['--recover', 'test', '--rail', 'validator=openai'], {
    launcher,
    transport: fakeTransport(head),
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.lines.map((line) => line.step)).toEqual([
    'validator',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(run.lines[0]).toMatchObject({ state_before: 'blocked', state_after: 'reviewing' });
  expect(calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
  const log = events();
  const at = log.findIndex((event) => event.from === 'blocked');
  expect(log.slice(at, at + 2).map((event) => [event.from, event.to])).toEqual([
    ['blocked', 'validating'],
    ['validating', 'reviewing'],
  ]);
  expect(log.at(-1)?.to).toBe('merged');
  expect(before).toBe(2);
});

it('AC6 stops at blocked without the option and starts no session', async () => {
  await blockedByValidation();
  const ledger = JSON.stringify(events());
  const { calls, launcher } = fakeLauncher();
  const run = await drive([], { launcher, transport: fakeTransport(head) });
  expect(run.exitCode).toBe(1);
  expect(run.lines).toEqual([]);
  expect(run.stderr).toContain('blocked');
  expect(calls).toEqual([]);
  expect(JSON.stringify(events())).toBe(ledger);
});

it('AC6 runs one recovery step only and stops when the recovered validation is rejected again', async () => {
  await blockedByValidation();
  const { calls, launcher } = fakeLauncher({ validator: rejected });
  const run = await drive(['--recover', 'test', '--rail', 'validator=openai'], { launcher });
  expect(run.exitCode).toBe(1);
  expect(calls).toHaveLength(1);
  expect(run.lines).toHaveLength(1);
  expect(events().at(-1)?.to).toBe('blocked');
});

it('AC6 recovers with --recover implementation and continues to merged', async () => {
  await blockedByValidation();
  const { calls, launcher } = fakeLauncher({
    implementer: (call, packet) => {
      writeFileSync(join(call.cwd, 'README.md'), 'fix\n');
      commitAll(call.cwd, 'fix');
      return {
        schema: 'result.v1',
        spec,
        role: 'implementer',
        model: packet.model,
        tool: call.command,
        head_sha: git(call.cwd, 'rev-parse', 'HEAD'),
        started_at: '2026-12-18T10:00:00Z',
        duration_ms: 1,
        status: 'READY',
        files: ['README.md'],
        gates: [{ name: 'gate:fast', status: 'pass' }],
        deviations: [],
      };
    },
  });
  const run = await drive(['--recover', 'implementation'], {
    launcher,
    transport: fakeTransport(head),
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.lines.map((line) => line.step)).toEqual([
    'implementer',
    'validator',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(calls[0]?.role).toBe('implementer');
  const log = events();
  const at = log.findIndex((event) => event.from === 'blocked');
  expect(log.slice(at, at + 2).map((event) => event.to)).toEqual(['implementing', 'validating']);
});

it('AC7 refuses an unknown class or a missing value with exit 2', async () => {
  fx.approve();
  for (const args of [['--recover'], ['--recover', 'nope'], ['--recover', '--rail']])
    await expect(drive(args)).rejects.toMatchObject({ exitCode: 2 });
  await expect(drive(['--recover', 'test', '--recover', 'test'])).rejects.toMatchObject({
    exitCode: 2,
  });
});

/** Two failed full-gate rounds: the first rejected, the second rejected after a test recovery. */
async function twoRejectedRounds() {
  await blockedByValidation();
  const { launcher } = fakeLauncher({
    validator: (call, packet) => {
      writeFileSync(join(call.cwd, 'tests/acceptance', spec, 'again.txt'), 'x\n');
      commitAll(call.cwd, 'acceptance');
      return rejected(call, packet);
    },
  });
  mkdirSync(join(fx.tree, 'tests/acceptance', spec), { recursive: true });
  await drive(['--recover', 'test', '--rail', 'validator=openai'], { launcher });
  expect(events().at(-1)?.to).toBe('blocked');
  expect(events().filter((event) => event.gate === 'gate:full')).toHaveLength(2);
}

it('stops before a recovery that would start round 3', async () => {
  for (const kind of ['test', 'implementation']) {
    await twoRejectedRounds();
    const { calls, launcher } = fakeLauncher();
    const ledger = JSON.stringify(events());
    const run = await drive(['--recover', kind, '--rail', 'validator=claude'], { launcher });
    expect(run.exitCode).toBe(1);
    expect(run.lines).toEqual([]);
    expect(run.stderr).toContain('not converging');
    expect(calls).toEqual([]);
    expect(JSON.stringify(events())).toBe(ledger);
    fx.cleanup();
    fx = makeFixture();
  }
});

it('applies --recover only to the block present at start', async () => {
  fx.approve();
  const { calls, launcher } = fakeLauncher({ validator: rejected });
  const run = await drive(['--recover', 'test'], { launcher });
  expect(run.exitCode).toBe(1);
  expect(calls.map((call) => call.role)).toEqual(['implementer', 'validator']);
  expect(events().at(-1)?.to).toBe('blocked');
  expect(events().some((event) => event.from === 'blocked')).toBe(false);
});

it('refuses --recover on a budget block before any step line', async () => {
  fx.approve();
  const { launcher } = fakeLauncher({}, 100000);
  await drive([], { launcher });
  expect(events().at(-1)).toMatchObject({ to: 'blocked', failure: 'budget' });
  const second = fakeLauncher();
  const run = await drive(['--recover', 'test'], { launcher: second.launcher });
  expect(run.exitCode).toBe(1);
  expect(run.lines).toEqual([]);
  expect(run.stderr).toContain('budget');
  expect(second.calls).toEqual([]);
});

it('SPEC-058 drive --recover test --escalate reuses the large validator model', async () => {
  useLargeValidator();
  await blockedByValidation();
  const { calls, launcher } = fakeLauncher();
  const run = await drive(['--recover', 'test', '--escalate'], {
    launcher,
    transport: fakeTransport(head),
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
  expect(run.stderr).not.toContain('earlier validator');
});

it('SPEC-033 AC3 drive --recover test --escalate runs the recovery validator on the large model', async () => {
  useHaikuValidator();
  await blockedByValidation();
  const { calls, launcher } = fakeLauncher();
  const run = await drive(['--recover', 'test', '--escalate'], {
    launcher,
    transport: fakeTransport(head),
  });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.lines.map((line) => line.step)).toEqual([
    'validator',
    'publish',
    'pr-reviewer',
    'merge',
  ]);
  expect(calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
  const log = events();
  const at = log.findIndex((event) => event.from === 'blocked');
  expect(log[at + 1]).toMatchObject({ to: 'reviewing', model: 'claude-opus-5-6' });
  // Later steps use the rail's normal models.
  expect(log.find((event) => event.role === 'pr-reviewer')?.model).toBe('claude-haiku-5-5');
  expect(log.at(-1)?.to).toBe('merged');
});

it('SPEC-033 AC3 drive refuses --escalate without --recover test with exit 2', async () => {
  fx.approve();
  for (const args of [['--escalate'], ['--recover', 'implementation', '--escalate']])
    await expect(drive(args)).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('--escalate'),
    });
  await expect(drive(['--recover', 'test', '--escalate', '--escalate'])).rejects.toMatchObject({
    exitCode: 2,
  });
});
