import { writeFileSync } from 'node:fs';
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
