import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  exitOf,
  fakeLaunchers,
  fakeTransport,
  SPEC,
} from './support.ts';

describe('SPEC-018 AC6: convergence limits', () => {
  afterEach(cleanup);

  it('AC6: a third validation round is refused as not converging, without starting it', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, { validator: { body: { verdict: 'REJECTED' } } });
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(1);
    expect(result.stderr).toMatch(/converg/i);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(2);
    const validatorSteps = result.steps.filter((s) => s.role === 'validator');
    expect(validatorSteps.length).toBeLessThanOrEqual(2);
  }, 10_000);

  it('AC6: a step limit reached before the next step exits 1 without starting that step', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    // The step limit is injected as `stepLimit`; the doc only says it is injectable.
    const result = await drive(fx, [SPEC], {
      launcher,
      transport: fakeTransport(),
      stepLimit: 2,
    });

    expect(exitOf(result)).toBe(1);
    expect(result.stderr).toMatch(/converg|limit|step/i);
    expect(result.steps).toHaveLength(2);
    expect(calls).toHaveLength(2);
  }, 10_000);
});
