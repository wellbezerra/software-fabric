import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  type DriveStart,
  drive,
  driveStart,
  events,
  expectDriveLedgerUnchanged,
  type Fixture,
  fakeLaunchers,
  issueNext,
  latestRound,
  openFixture,
  type Packet,
  REMOVED_REFUSAL,
  ROUND_ONE_VALIDATOR,
  recordingTransport,
  rejectedBody,
  SPEC,
  said,
  submit,
  writeResult,
} from './support.ts';

describe('SPEC-058 AC6: the round limit still holds', () => {
  let fx: Fixture;
  let start: DriveStart;
  beforeAll(async () => {
    fx = await openFixture();
    await blockedByValidation(fx);
    // Round two runs as a test recovery on the same validator model and is rejected again.
    const issued = await issueNext(fx, ['--recover', 'test']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(issued.packet?.model).toBe(ROUND_ONE_VALIDATOR);
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/round-two.test.ts`]: '// round two\n' },
      `test(${SPEC}): round two acceptance`,
    );
    await writeResult(fx.dir, issued.packet as Packet, await rejectedBody(fx.dir));
    const submitted = await submit(fx);
    expect(submitted.code, submitted.stderr).toBe(1);
    const list = await events(fx.dir);
    expect(list.at(-1)).toMatchObject({ from: 'validating', to: 'blocked' });
    expect(latestRound(list)).toBe(2);
    start = await driveStart(fx);
  }, 60_000);
  afterAll(cleanup);

  it('AC6: drive --recover test exits 1 as not converging, starts no session and leaves the ledger unchanged', async () => {
    const launcher = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC, '--recover', 'test'], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });

    expect(result.exitCode).toBe(1);
    expect(said(result)).toContain('is not converging');
    expect(said(result)).not.toContain(REMOVED_REFUSAL);
    expect(launcher.calls).toHaveLength(0);
    await expectDriveLedgerUnchanged(fx, start);
  }, 10_000);
});
