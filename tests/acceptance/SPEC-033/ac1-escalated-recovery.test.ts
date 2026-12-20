import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  events,
  head,
  issueNext,
  latestRound,
  ledgerBytes,
  openFixture,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

describe('SPEC-033 AC1: escalated recovery packet', () => {
  afterEach(cleanup);

  it('AC1: next --recover test --escalate issues a validator packet on the claude large model, and a delivery submits as a normal test recovery', async () => {
    // Round one: the implementer ran on claude-sonnet-5-5 (mid), the validator on claude-haiku-5-5 (small).
    const fx = await openFixture();
    await blockedByValidation(fx);
    const before = await events(fx.dir);
    const beforeBytes = await ledgerBytes(fx.dir);
    const round = latestRound(before) + 1;

    const issued = await issueNext(fx, ['--recover', 'test', '--escalate']);
    expect(issued.code, issued.stderr).toBe(0);
    const packet = issued.packet;
    expect(packet).toMatchObject({
      schema: 'packet.v1',
      spec: SPEC,
      role: 'validator',
      rail: 'claude',
      model: 'claude-opus-5-5',
      recover: 'test',
      escalated: true,
      writes: [`tests/acceptance/${SPEC}/**`],
    });
    expect(packet?.base_sha).toBe(await head(fx.dir));

    // The recovery validator delivers an acceptance-only commit, then the result is submitted.
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/escalated.test.ts`]: '// escalated acceptance\n' },
      `test(${SPEC}): escalated acceptance evidence`,
    );
    const delivered = await head(fx.dir);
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
  }, 10_000);
});
