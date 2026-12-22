import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  type DriveStart,
  drive,
  driveStart,
  expectDriveLedgerUnchanged,
  type Fixture,
  fakeLaunchers,
  IMPLEMENTER,
  IMPLEMENTER_REFUSAL,
  issueNext,
  ledgerBytes,
  modelsWithClaudeLarge,
  openFixture,
  packetFiles,
  REMOVED_REFUSAL,
  recordingTransport,
  SPEC,
  said,
} from './support.ts';

/** A spec blocked by round one, with tiers.large set to the implementer's model. */
async function blockedWithImplementerLarge(): Promise<Fixture> {
  const fx = await openFixture({ models: modelsWithClaudeLarge(IMPLEMENTER) });
  await blockedByValidation(fx);
  return fx;
}

describe('SPEC-058 AC3: the implementer model is still refused', () => {
  afterAll(cleanup);

  describe('next', () => {
    let fx: Fixture;
    beforeAll(async () => {
      fx = await blockedWithImplementerLarge();
    }, 60_000);

    it("AC3: next --recover test --escalate exits 1 naming used the implementer's model, writes no packet and leaves the ledger unchanged", async () => {
      const bytes = await ledgerBytes(fx.dir);
      const packets = await packetFiles(fx);

      const refused = await issueNext(fx, ['--recover', 'test', '--escalate']);
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(IMPLEMENTER_REFUSAL);
      expect(said(refused)).not.toContain(REMOVED_REFUSAL);
      expect(refused.packet).toBeUndefined();
      expect(await packetFiles(fx)).toEqual(packets);
      expect(await ledgerBytes(fx.dir)).toEqual(bytes);
    }, 10_000);
  });

  describe('drive on another copy', () => {
    let fx: Fixture;
    let start: DriveStart;
    beforeAll(async () => {
      fx = await blockedWithImplementerLarge();
      start = await driveStart(fx);
    }, 60_000);

    it("AC3: drive --recover test --escalate exits 1 naming used the implementer's model, starts no session, writes no packet and leaves the ledger unchanged", async () => {
      const packets = await packetFiles(fx);
      const launcher = fakeLaunchers(fx);

      const result = await drive(fx, [SPEC, '--recover', 'test', '--escalate'], {
        launcher: launcher.launcher,
        transport: recordingTransport(),
      });
      expect(result.exitCode).toBe(1);
      expect(said(result)).toContain(IMPLEMENTER_REFUSAL);
      expect(said(result)).not.toContain(REMOVED_REFUSAL);
      expect(launcher.calls).toHaveLength(0);
      expect(await packetFiles(fx)).toEqual(packets);
      await expectDriveLedgerUnchanged(fx, start);
    }, 10_000);
  });
});
