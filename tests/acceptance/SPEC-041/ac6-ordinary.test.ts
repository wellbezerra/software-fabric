import { afterEach, describe, expect, it } from 'vitest';
import {
  awaitingMerge,
  cleanup,
  drive,
  git,
  ledgerBytes,
  PR_NUMBER,
  readLedger,
  SPEC,
  sessions,
  WRITES,
  worktreeOf,
} from './support.ts';

describe('SPEC-041 AC6: preserve ordinary behavior', () => {
  afterEach(cleanup);

  it('AC6: plain drive on awaiting_merge with a failed gate keeps its merge checks: no reopen, no merge, history unchanged', async () => {
    const ctx = await awaitingMerge();
    const launch = sessions(ctx.fx);
    const run = await drive(ctx.fx, [SPEC], {
      launcher: launch.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(launch.calls).toHaveLength(0);
    expect(ctx.github.merges).toHaveLength(0);
    expect((await ledgerBytes(worktreeOf(ctx.fx))).equals(ctx.prefix)).toBe(true);
  }, 10_000);

  it('AC6: drive --recover implementation on awaiting_merge is refused without reopening', async () => {
    const ctx = await awaitingMerge();
    const launch = sessions(ctx.fx);
    const from = ctx.github.log.length;
    const run = await drive(ctx.fx, [SPEC, '--recover', 'implementation'], {
      launcher: launch.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(launch.calls).toHaveLength(0);
    for (const name of WRITES) expect(ctx.github.log.slice(from)).not.toContain(name);
    expect((await ledgerBytes(worktreeOf(ctx.fx))).equals(ctx.prefix)).toBe(true);
    expect((await readLedger(worktreeOf(ctx.fx))).at(-1)?.to).toBe('awaiting_merge');
  }, 10_000);

  it('AC6: once the gate of the approved SHA succeeds, plain drive merges it as before', async () => {
    const ctx = await awaitingMerge();
    ctx.github.clearChecks(ctx.approvedSha);
    const launch = sessions(ctx.fx);
    const run = await drive(ctx.fx, [SPEC], {
      launcher: launch.launcher,
      transport: ctx.github.transport,
    });

    expect(run.error, run.stderr).toBeUndefined();
    expect(run.exitCode, run.stderr).toBe(0);
    expect(launch.calls).toHaveLength(0);
    expect(ctx.github.merges).toEqual([{ number: PR_NUMBER, sha: ctx.approvedSha }]);
    expect(await git(worktreeOf(ctx.fx), 'rev-parse', 'HEAD')).toBe(ctx.approvedSha);
    const ledger = await readLedger(worktreeOf(ctx.fx));
    expect(ledger.some((e) => e.from === 'awaiting_merge' && e.to === 'blocked')).toBe(false);
    expect(ledger.at(-1)).toMatchObject({ to: 'merged' });
  }, 10_000);
});
