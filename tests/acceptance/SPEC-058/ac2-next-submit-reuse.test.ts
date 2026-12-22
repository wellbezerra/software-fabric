import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  events,
  type Fixture,
  issueNext,
  openFixture,
  type Packet,
  REMOVED_REFUSAL,
  ROUND_ONE_VALIDATOR,
  SPEC,
  said,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

describe('SPEC-058 AC2: next and submit accept the reused model', () => {
  let fx: Fixture;
  beforeAll(async () => {
    fx = await openFixture();
    await blockedByValidation(fx);
  }, 60_000);
  afterAll(cleanup);

  it('AC2: next --recover test issues a packet on the round-one validator model and submit takes the spec to reviewing', async () => {
    const issued = await issueNext(fx, ['--recover', 'test']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(said(issued)).not.toContain(REMOVED_REFUSAL);
    expect(issued.packet).toMatchObject({
      role: 'validator',
      model: ROUND_ONE_VALIDATOR,
      recover: 'test',
    });

    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/recovery.test.ts`]: '// recovery acceptance\n' },
      `test(${SPEC}): recovery acceptance`,
    );
    await writeResult(fx.dir, issued.packet as Packet, await validatedBody(fx.dir));

    const submitted = await submit(fx);
    expect(submitted.code, submitted.stderr).toBe(0);
    expect(said(submitted)).not.toContain(REMOVED_REFUSAL);
    expect((await events(fx.dir)).at(-1)).toMatchObject({ to: 'reviewing' });
  }, 10_000);
});
