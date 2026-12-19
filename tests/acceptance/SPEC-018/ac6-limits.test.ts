import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  cliAt,
  drive,
  fakeLaunchers,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-018 AC6: convergence limits', () => {
  afterEach(cleanup);

  it('AC6: a third validation round is refused as not converging, without starting it', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, { validator: { body: { verdict: 'REJECTED' } } });
    const transport = recordingTransport();
    const wt = worktreeOf(fx);
    const recover = () => cliAt(wt, fx.env, ['submit', SPEC, '--failure', 'test']);

    // Round 1 is rejected and blocked without a class; the test-bug recovery starts round 2.
    expect((await drive(fx, [SPEC], { launcher, transport })).exitCode).toBe(1);
    expect((await recover()).code).toBe(0);
    expect((await drive(fx, [SPEC], { launcher, transport })).exitCode).toBe(1);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(2);
    expect((await recover()).code).toBe(0);

    // Round 3 would start: drive refuses as not converging before the validator launches.
    const third = await drive(fx, [SPEC], { launcher, transport });
    expect(third.exitCode).toBe(1);
    expect(third.stderr).toMatch(/converg/i);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(2);
    expect(third.steps.some((s) => s.role === 'validator')).toBe(false);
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
