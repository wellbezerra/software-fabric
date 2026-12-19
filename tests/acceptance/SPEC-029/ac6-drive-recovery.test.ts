import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  drive,
  events,
  fakeLaunchers,
  ledgerBytes,
  openFixture,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-029 AC6: drive recovery', () => {
  afterEach(cleanup);

  it('AC6: drive --recover test runs one recovery step from blocked, then continues to merged', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);
    const launcher = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC, '--recover', 'test', '--rail', 'validator=openai'], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });

    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(launcher.calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
    expect(launcher.calls[0]).toMatchObject({ rail: 'openai', tool: 'codex', model: 'gpt-6-luna' });
    expect(result.steps.map((step) => step.step)).toEqual([
      'validator',
      'publish',
      'pr-reviewer',
      'merge',
    ]);
    expect(result.steps[0]).toMatchObject({ state_before: 'blocked' });
    for (const step of result.steps) expect(step.exit_code).toBe(0);
    expect(result.steps.at(-1)?.state_after).toBe('merged');

    const ledger = await events(worktreeOf(fx));
    expect(
      ledger.some((e) => e.from === 'blocked' && e.to === 'validating' && e.failure === 'test'),
    ).toBe(true);
    expect(ledger.at(-1)).toMatchObject({ to: 'merged' });
  }, 10_000);

  it('AC6: drive without the option stops at blocked with exit 1, starts no session and leaves the ledger unchanged', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);
    const launcher = fakeLaunchers(fx);
    const before = await ledgerBytes(fx.dir);

    const result = await drive(fx, [SPEC], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });

    expect(result.error).toBeUndefined();
    expect(result.exitCode).toBe(1);
    expect(launcher.calls).toHaveLength(0);
    expect(result.steps.filter((step) => step.exit_code === 0)).toHaveLength(0);
    expect(result.stderr).toMatch(/blocked/i);
    expect(await ledgerBytes(fx.dir)).toEqual(before);
  }, 10_000);
});
