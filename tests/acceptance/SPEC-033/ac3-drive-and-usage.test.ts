import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  drive,
  events,
  fakeLaunchers,
  issueNext,
  openFixture,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-033 AC3: drive and usage', () => {
  afterEach(cleanup);

  it('AC3: drive --recover test --escalate starts the recovery validator on the large model, then later steps use the normal models, to merged', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);
    const launcher = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC, '--recover', 'test', '--escalate'], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });

    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(launcher.calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
    expect(launcher.calls[0]).toMatchObject({
      rail: 'claude',
      tool: 'claude',
      model: 'claude-opus-5-5',
    });
    expect(launcher.calls[1]).toMatchObject({ rail: 'claude', model: 'claude-haiku-5-5' });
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

  it('AC3: next --escalate without --recover exits 2 and names the escalate option', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);

    const refused = await issueNext(fx, ['--escalate']);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toMatch(/escalate/i);
    expect(refused.packet).toBeUndefined();
  }, 10_000);

  it('AC3: next --recover implementation --escalate exits 2 and names the escalate option', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);

    const refused = await issueNext(fx, ['--recover', 'implementation', '--escalate']);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toMatch(/escalate/i);
    expect(refused.packet).toBeUndefined();
  }, 10_000);
});
