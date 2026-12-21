import { afterEach, describe, expect, it } from 'vitest';
import {
  ACCEPTANCE,
  awaitingMerge,
  cleanup,
  countingSync,
  drive,
  git,
  ledgerBytes,
  RECOVER,
  readLedger,
  sessions,
  testBlocks,
  worktreeOf,
} from './support.ts';

describe('SPEC-041 AC5: resume safely', () => {
  afterEach(cleanup);

  it('AC5: after a stop right after the test block, a resume continues blocked recovery exactly once without editing earlier records', async () => {
    const ctx = await awaitingMerge();
    const wt = worktreeOf(ctx.fx);

    // The first attempt stops immediately after recording the block: the Project sync crashes,
    // and so would any session launch.
    const crashed = sessions(ctx.fx, {}, async () => {
      throw new Error('acceptance fixture: stopped after the test block');
    });
    const stop = await drive(ctx.fx, RECOVER, {
      launcher: crashed.launcher,
      transport: ctx.github.transport,
      sync: async () => {
        throw new Error('acceptance fixture: stopped after the test block');
      },
    });
    expect(stop.exitCode).not.toBe(0);
    expect(crashed.calls).toHaveLength(0);
    expect(ctx.github.merges).toHaveLength(0);
    const stopped = await readLedger(wt);
    expect(testBlocks(stopped)).toHaveLength(1);
    const afterStop = await ledgerBytes(wt);
    expect(afterStop.subarray(0, ctx.prefix.length).equals(ctx.prefix)).toBe(true);

    // The resume runs the updated driver on the same (older) checkout.
    const resumed = sessions(ctx.fx);
    const sync = countingSync();
    const run = await drive(ctx.fx, RECOVER, {
      launcher: resumed.launcher,
      transport: ctx.github.transport,
      sync: sync.sync,
    });

    expect(run.error, run.stderr).toBeUndefined();
    expect(run.exitCode, run.stderr).toBe(0);
    const final = await ledgerBytes(wt);
    // Every record written before the resume is kept unchanged.
    expect(final.subarray(0, afterStop.length).equals(afterStop)).toBe(true);
    const ledger = await readLedger(wt);
    expect(testBlocks(ledger)).toHaveLength(1);
    expect(
      ledger.filter((e) => e.from === 'blocked' && e.to === 'validating' && e.failure === 'test'),
    ).toHaveLength(1);
    expect(ledger.filter((e) => e.to === 'merged')).toHaveLength(1);
    expect(ledger.at(-1)).toMatchObject({ to: 'merged' });
    // Exactly one validator and one fresh review in the resume, with the Project synced.
    expect(resumed.calls.map((c) => c.role)).toEqual(['validator', 'pr-reviewer']);
    expect(sync.counter.calls).toBeGreaterThan(0);
    // No factory change is needed on the spec branch: the recovery only adds acceptance files.
    const changed = (await git(wt, 'diff', '--name-only', ctx.approvedSha, 'HEAD'))
      .split('\n')
      .filter((line) => line !== '');
    expect(changed.length).toBeGreaterThan(0);
    for (const path of changed) expect(path.startsWith(ACCEPTANCE)).toBe(true);
    expect(ctx.github.merges).toHaveLength(1);
  }, 10_000);

  it('AC5: a further resume after the merge does not reopen or append another test block', async () => {
    const ctx = await awaitingMerge();
    const wt = worktreeOf(ctx.fx);
    const first = sessions(ctx.fx);
    const done = await drive(ctx.fx, RECOVER, {
      launcher: first.launcher,
      transport: ctx.github.transport,
    });
    expect(done.exitCode, done.stderr).toBe(0);
    const bytes = await ledgerBytes(wt);

    const again = sessions(ctx.fx);
    await drive(ctx.fx, RECOVER, { launcher: again.launcher, transport: ctx.github.transport });
    expect(again.calls).toHaveLength(0);
    expect(ctx.github.merges).toHaveLength(1);
    const after = await ledgerBytes(wt);
    expect(after.subarray(0, bytes.length).equals(bytes)).toBe(true);
    expect(testBlocks(await readLedger(wt))).toHaveLength(1);
  }, 10_000);
});
