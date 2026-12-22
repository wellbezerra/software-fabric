import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  type Fixture,
  ledgerBytes,
  MODELS_YAML,
  nextPacket,
  openFixture,
  type Packet,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

const OPENAI_VALIDATOR = '    validator:\n      model: gpt-6-luna';

// Fixtures made in beforeAll are removed only in afterAll, so they outlive the cases that use them.
describe('SPEC-029 AC4: independent recovery validator', () => {
  afterAll(cleanup);

  // Owner decision #231 (SPEC-056): a test recovery may reuse an earlier validator's model in a
  // fresh session, as long as it differs from the implementer.
  describe('test recovery packet on the earlier validator model', () => {
    let fx: Fixture;
    beforeAll(async () => {
      fx = await openFixture();
      // Round one ran on the claude rail, whose validator model is claude-haiku-5-5.
      await blockedByValidation(fx);
    }, 60_000);

    it('AC4: a test recovery packet on the earlier validator model is issued (#231)', async () => {
      const issued = await nextPacket(fx, ['--recover', 'test']);
      expect(issued.code, issued.stderr).toBe(0);
      expect(issued.packet?.model).toBe('claude-haiku-5-5');
    }, 10_000);
  });

  describe('test recovery packet on another rail', () => {
    let fx: Fixture;
    beforeAll(async () => {
      fx = await openFixture();
      await blockedByValidation(fx);
    }, 60_000);

    it('AC4: another rail issues a test recovery packet on a different validator model', async () => {
      const control = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
      expect(control.code, control.stderr).toBe(0);
      expect(control.packet?.model).not.toBe('claude-haiku-5-5');
    }, 10_000);
  });

  describe('test recovery packet on the implementer model', () => {
    let fx: Fixture;
    let bytes: Buffer;
    // The openai validator is given the implementer model of this spec (claude-sonnet-5-5).
    const models = MODELS_YAML.replace(
      OPENAI_VALIDATOR,
      '    validator:\n      model: claude-sonnet-5-5',
    );
    beforeAll(async () => {
      fx = await openFixture({ models });
      await blockedByValidation(fx);
      bytes = await ledgerBytes(fx.dir);
    }, 60_000);

    it('AC4: a test recovery packet on the implementer model is refused and the ledger is unchanged', async () => {
      expect(models).not.toBe(MODELS_YAML);
      const refused = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
      expect(refused.code).toBe(1);
      expect(refused.stderr.length).toBeGreaterThan(0);
      expect(refused.packet).toBeUndefined();
      expect(await ledgerBytes(fx.dir)).toEqual(bytes);
    }, 10_000);
  });

  // Blocked spec with an issued recovery packet and an independent acceptance commit. Each split
  // case gets its own copy, because the accepted control changes the ledger.
  // The packet of this recovery is on the openai rail, so a claude-haiku-5-5 result does not
  // match its assignment.
  describe('recovery result submitted with a model other than its packet', () => {
    interface RecoveryState {
      fx: Fixture;
      packet: Packet;
      bytes: Buffer;
    }

    async function recoverySetup(): Promise<RecoveryState> {
      const fx = await openFixture();
      await blockedByValidation(fx);
      const issued = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
      expect(issued.code, issued.stderr).toBe(0);
      await commitFiles(
        fx.dir,
        { [`tests/acceptance/${SPEC}/independent.test.ts`]: '// independent\n' },
        `test(${SPEC}): independent acceptance`,
      );
      return {
        fx,
        packet: issued.packet as Packet,
        bytes: await ledgerBytes(fx.dir),
      };
    }

    describe('refusal', () => {
      let state: RecoveryState;
      beforeAll(async () => {
        state = await recoverySetup();
      }, 60_000);

      it('AC4: a recovery result submitted with a model other than its packet is refused and the ledger is unchanged', async () => {
        const { fx, packet, bytes } = state;
        await writeResult(fx.dir, packet, {
          ...(await validatedBody(fx.dir)),
          model: 'claude-haiku-5-5',
        });
        const refused = await submit(fx);
        expect(refused.code).toBe(1);
        expect(await ledgerBytes(fx.dir)).toEqual(bytes);
      }, 10_000);
    });

    describe('control', () => {
      let state: RecoveryState;
      beforeAll(async () => {
        state = await recoverySetup();
      }, 60_000);

      it('AC4: the same recovery result with the validator model of its packet is accepted', async () => {
        const { fx, packet } = state;
        await writeResult(fx.dir, packet, await validatedBody(fx.dir));
        const accepted = await submit(fx);
        expect(accepted.code, accepted.stderr).toBe(0);
      }, 10_000);
    });
  });
});
