import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  type Fixture,
  issueNext,
  ledgerBytes,
  MISMATCH_REFUSAL,
  OTHER_MODEL,
  openFixture,
  type Packet,
  REMOVED_REFUSAL,
  ROUND_ONE_VALIDATOR,
  SPEC,
  said,
  submit,
  UNMOVED_HEAD_REFUSAL,
  validatedBody,
  writeResult,
} from './support.ts';

interface Issued {
  fx: Fixture;
  packet: Packet;
}

/** A blocked spec with an issued test recovery packet on the round-one validator model. */
async function issuedRecovery(): Promise<Issued> {
  const fx = await openFixture();
  await blockedByValidation(fx);
  const issued = await issueNext(fx, ['--recover', 'test']);
  expect(issued.code, issued.stderr).toBe(0);
  expect(issued.packet?.model).toBe(ROUND_ONE_VALIDATOR);
  return { fx, packet: issued.packet as Packet };
}

describe('SPEC-058 AC4: the fresh session is still required', () => {
  afterAll(cleanup);

  describe('unchanged HEAD', () => {
    let state: Issued;
    beforeAll(async () => {
      state = await issuedRecovery();
    }, 60_000);

    it('AC4: a passing result without a new commit is refused with test recovery must move HEAD and the ledger bytes do not change', async () => {
      const { fx, packet } = state;
      await writeResult(fx.dir, packet, await validatedBody(fx.dir));
      const bytes = await ledgerBytes(fx.dir);

      const refused = await submit(fx);
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(UNMOVED_HEAD_REFUSAL);
      expect(said(refused)).not.toContain(REMOVED_REFUSAL);
      expect(await ledgerBytes(fx.dir)).toEqual(bytes);
    }, 10_000);
  });

  describe('another model on another copy', () => {
    let state: Issued;
    beforeAll(async () => {
      state = await issuedRecovery();
    }, 60_000);

    it('AC4: a result with a commit but another model is refused with the assignment mismatch text and the ledger bytes do not change', async () => {
      const { fx, packet } = state;
      expect(OTHER_MODEL).not.toBe(packet.model);
      await commitFiles(
        fx.dir,
        { [`tests/acceptance/${SPEC}/recovery.test.ts`]: '// recovery acceptance\n' },
        `test(${SPEC}): recovery acceptance`,
      );
      await writeResult(fx.dir, packet, { ...(await validatedBody(fx.dir)), model: OTHER_MODEL });
      const bytes = await ledgerBytes(fx.dir);

      const refused = await submit(fx);
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(MISMATCH_REFUSAL);
      expect(said(refused)).not.toContain(REMOVED_REFUSAL);
      expect(await ledgerBytes(fx.dir)).toEqual(bytes);
    }, 10_000);
  });
});
