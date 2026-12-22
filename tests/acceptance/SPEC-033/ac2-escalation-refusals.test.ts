import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  issueNext,
  ledgerBytes,
  modelsWithClaudeLarge,
  openFixture,
  packetFiles,
} from './support.ts';

describe('SPEC-033 AC2: escalation refusals', () => {
  afterEach(cleanup);

  it('AC2: escalating to a large model equal to the implementer model exits 1 naming the model, and writes nothing', async () => {
    // tiers.large is set to the implementer model of this spec (claude-sonnet-5-5).
    const fx = await openFixture({ models: modelsWithClaudeLarge('claude-sonnet-5-5') });
    await blockedByValidation(fx);
    const bytes = await ledgerBytes(fx.dir);
    const packets = await packetFiles(fx);

    const refused = await issueNext(fx, ['--recover', 'test', '--escalate']);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('claude-sonnet-5-5');
    expect(refused.packet).toBeUndefined();
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
    expect(await packetFiles(fx)).toEqual(packets);
  }, 10_000);

  it('AC2: escalating to a large model equal to an earlier validator model issues its packet (#231)', async () => {
    // tiers.large is set to the validator model of round one (claude-haiku-5-5). Owner decision
    // #231 (SPEC-056) lets a test recovery reuse an earlier validator's model.
    const fx = await openFixture({ models: modelsWithClaudeLarge('claude-haiku-5-5') });
    await blockedByValidation(fx);

    const issued = await issueNext(fx, ['--recover', 'test', '--escalate']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(issued.packet?.model).toBe('claude-haiku-5-5');
  }, 10_000);
});
