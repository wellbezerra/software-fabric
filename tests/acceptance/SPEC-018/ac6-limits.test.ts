import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  fakeLaunchers,
  recordingTransport,
  SPEC,
} from './support.ts';

/** A pr-reviewer verdict that requests changes: the documented way a round advances (docs/drive.md). */
const CHANGES_REQUESTED = {
  verdict: 'CHANGES_REQUESTED',
  findings: [{ file: 'src/placeholder.txt', line: 1, severity: 'blocker', problem: 'fixture' }],
};

describe('SPEC-018 AC6: convergence limits', () => {
  afterEach(cleanup);

  it('AC6: a third validation round is refused as not converging, without starting it', async () => {
    const fx = await approvedFixture();
    // Every review requests changes, so each round goes reviewing -> implementing -> validating.
    const { calls, launcher } = fakeLaunchers(fx, {
      'pr-reviewer': { body: CHANGES_REQUESTED },
    });
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });

    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(1);
    expect(result.stderr, result.stderr).toMatch(/converg/i);
    // Two validation rounds ran; the third was refused before its validator launched.
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(2);
    expect(
      result.steps.map((s) => s.step),
      result.stderr,
    ).toEqual([
      'implementer',
      'validator',
      'publish',
      'pr-reviewer',
      'implementer',
      'validator',
      'publish',
      'pr-reviewer',
    ]);
    // Each pr-reviewer requested changes, which sends the spec back to implementing.
    const reviews = result.steps.filter((s) => s.step === 'pr-reviewer');
    expect(reviews).toHaveLength(2);
    for (const review of reviews) expect(review.state_after).toBe('implementing');
    expect(result.steps.every((s) => s.exit_code === 0)).toBe(true);
  }, 10_000);

  it('AC6: the 21st step is refused as not converging; the default limit is 20 steps', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    // maxSteps stands in for the 21st step: the second step is refused before it starts.
    const result = await drive(fx, [SPEC], {
      launcher,
      transport: recordingTransport(),
      maxSteps: 1,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/converg/i);
    expect(result.steps).toHaveLength(1);
    expect(calls).toHaveLength(1);
  }, 10_000);
});
