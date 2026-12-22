import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  type Fixture,
  issueNext,
  modelsWithClaudeLarge,
  openFixture,
  REMOVED_REFUSAL,
  ROUND_ONE_VALIDATOR,
  said,
} from './support.ts';

describe('SPEC-058 AC5: escalation may reuse an earlier validator model', () => {
  let fx: Fixture;
  beforeAll(async () => {
    // tiers.large is the round-one validator model.
    fx = await openFixture({ models: modelsWithClaudeLarge(ROUND_ONE_VALIDATOR) });
    await blockedByValidation(fx);
  }, 60_000);
  afterAll(cleanup);

  it('AC5: next --recover test --escalate exits 0 with an escalated packet on the round-one validator model', async () => {
    const issued = await issueNext(fx, ['--recover', 'test', '--escalate']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(said(issued)).not.toContain(REMOVED_REFUSAL);
    expect(issued.packet).toMatchObject({
      role: 'validator',
      model: ROUND_ONE_VALIDATOR,
      escalated: true,
    });
  }, 10_000);
});
