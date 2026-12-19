import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  events,
  head,
  latestRound,
  ledgerBytes,
  nextPacket,
  openFixture,
  run,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

describe('SPEC-029 AC1: test recovery', () => {
  afterEach(cleanup);

  it('AC1: next --recover test issues a validator packet, and submit appends blocked to validating and the gate outcome in one write', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx);
    const before = await events(fx.dir);
    const beforeBytes = await ledgerBytes(fx.dir);
    const round = latestRound(before) + 1;

    const issued = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(issued.code, issued.stderr).toBe(0);
    const packet = issued.packet;
    expect(packet).toMatchObject({
      schema: 'packet.v1',
      spec: SPEC,
      role: 'validator',
      rail: 'openai',
      model: 'gpt-6-luna',
      recover: 'test',
      writes: [`tests/acceptance/${SPEC}/**`],
    });
    expect(packet?.base_sha).toBe(await head(fx.dir));
    expect(packet?.result_path).toMatch(new RegExp(`^\\.factory/results/${SPEC}/`));

    // A fresh validator delivers an acceptance-only commit that moves HEAD.
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/recovered.test.ts`]: '// recovered acceptance\n' },
      `test(${SPEC}): recover acceptance evidence`,
    );
    const delivered = await head(fx.dir);
    expect(delivered).not.toBe(packet?.base_sha);
    await writeResult(fx.dir, packet as NonNullable<typeof packet>, await validatedBody(fx.dir));

    const submitted = await submit(fx);
    expect(submitted.code, submitted.stderr).toBe(0);

    const added = (await events(fx.dir)).slice(before.length);
    expect(added).toHaveLength(2);
    expect(added[0]).toMatchObject({
      from: 'blocked',
      to: 'validating',
      failure: 'test',
      sha: delivered,
      round,
    });
    expect(typeof added[0]?.validatorAssignment).toBe('string');
    expect(added[1]).toMatchObject({
      from: 'validating',
      to: 'reviewing',
      gate: 'gate:full',
      exit_code: 0,
      sha: delivered,
      round,
    });
    const afterBytes = await ledgerBytes(fx.dir);
    expect(afterBytes.subarray(0, beforeBytes.length).equals(beforeBytes)).toBe(true);

    const verified = await run(fx, ['ledger', 'verify', SPEC]);
    expect(verified.code, verified.stderr).toBe(0);
  }, 10_000);
});
