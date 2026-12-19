import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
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

describe('SPEC-029 AC4: independent recovery validator', () => {
  afterEach(cleanup);

  it('AC4: a test recovery packet on the earlier validator model is refused and the ledger is unchanged; another rail then issues', async () => {
    const fx = await openFixture();
    // Round one ran on the claude rail, whose validator model is claude-haiku-5-5.
    await blockedByValidation(fx);
    const bytes = await ledgerBytes(fx.dir);

    const refused = await nextPacket(fx, ['--recover', 'test']);
    expect(refused.code).toBe(1);
    expect(refused.stderr.length).toBeGreaterThan(0);
    expect(refused.packet).toBeUndefined();
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);

    // Control: a different validator model on another rail is accepted.
    const control = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(control.code, control.stderr).toBe(0);
    expect(control.packet?.model).not.toBe('claude-haiku-5-5');
  }, 10_000);

  it('AC4: a test recovery packet on the implementer model is refused and the ledger is unchanged', async () => {
    // The openai validator is given the implementer model of this spec (claude-sonnet-5-5).
    const models = MODELS_YAML.replace(
      OPENAI_VALIDATOR,
      '    validator:\n      model: claude-sonnet-5-5',
    );
    expect(models).not.toBe(MODELS_YAML);
    const fx = await openFixture({ models });
    await blockedByValidation(fx);
    const bytes = await ledgerBytes(fx.dir);

    const refused = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(refused.code).toBe(1);
    expect(refused.stderr.length).toBeGreaterThan(0);
    expect(refused.packet).toBeUndefined();
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);

  it('AC4: a recovery result submitted with the earlier validator model is refused and the ledger is unchanged', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);
    const issued = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(issued.code, issued.stderr).toBe(0);
    const packet = issued.packet as Packet;
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/independent.test.ts`]: '// independent\n' },
      `test(${SPEC}): independent acceptance`,
    );
    const bytes = await ledgerBytes(fx.dir);

    await writeResult(fx.dir, packet, {
      ...(await validatedBody(fx.dir)),
      model: 'claude-haiku-5-5',
    });
    const refused = await submit(fx);
    expect(refused.code).toBe(1);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);

    // Control: the same delivery with the packet's own model is accepted.
    await writeResult(fx.dir, packet, await validatedBody(fx.dir));
    const accepted = await submit(fx);
    expect(accepted.code, accepted.stderr).toBe(0);
  }, 10_000);
});
