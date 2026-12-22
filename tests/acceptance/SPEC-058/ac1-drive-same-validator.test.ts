import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  type DriveStart,
  drive,
  driveStart,
  events,
  type Fixture,
  fakeLaunchers,
  openFixture,
  REMOVED_REFUSAL,
  ROUND_ONE_VALIDATOR,
  recordingTransport,
  SPEC,
  said,
  worktreeOf,
} from './support.ts';

describe('SPEC-058 AC1: drive recovers with the same validator model', () => {
  let fx: Fixture;
  let start: DriveStart;
  beforeAll(async () => {
    fx = await openFixture();
    // Round one was validated and rejected on the claude rail's validator model.
    await blockedByValidation(fx);
    start = await driveStart(fx);
  }, 60_000);
  afterAll(cleanup);

  it('AC1: drive --recover test starts one validator on the same model, records a fresh round 2 and reaches merged', async () => {
    const launcher = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC, '--recover', 'test'], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });

    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(said(result)).not.toContain(REMOVED_REFUSAL);

    // The first session is one validator on the round-one validator model.
    expect(launcher.calls[0]).toMatchObject({ role: 'validator', model: ROUND_ONE_VALIDATOR });
    expect(launcher.calls.filter((call) => call.role === 'validator')).toHaveLength(1);
    expect(launcher.calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
    expect(result.steps[0]).toMatchObject({ step: 'validator', state_before: 'blocked' });
    expect(result.steps.at(-1)?.state_after).toBe('merged');

    const copy = await events(worktreeOf(fx));
    const added = copy.slice(start.events.length);
    expect(copy.slice(0, start.events.length)).toEqual(start.events);
    const recovery = added.find((e) => e.from === 'blocked' && e.to === 'validating');
    expect(recovery).toMatchObject({ failure: 'test', round: 2 });
    const assignment = recovery?.validatorAssignment;
    expect(typeof assignment).toBe('string');
    expect(String(assignment).length).toBeGreaterThan(0);
    // A new assignment: no event before it carries the same one.
    const index = copy.indexOf(recovery as (typeof copy)[number]);
    for (const earlier of copy.slice(0, index)) {
      expect(earlier.validatorAssignment).not.toBe(assignment);
    }
    expect(copy.at(-1)).toMatchObject({ to: 'merged' });
  }, 10_000);
});
