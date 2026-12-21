import { afterEach, describe, expect, it } from 'vitest';
import {
  awaitingMerge,
  cleanup,
  drive,
  fullGateRuns,
  git,
  PR_NUMBER,
  RECOVER,
  readLedger,
  sessions,
  worktreeOf,
} from './support.ts';

describe('SPEC-041 AC3: require fresh delivery evidence', () => {
  afterEach(cleanup);

  it('AC3: the validator correction is republished to the same PR, gated, freshly approved and merged at the new SHA once its CI passes', async () => {
    const ctx = await awaitingMerge();
    const gatesBefore = await fullGateRuns(ctx.fx);
    const from = ctx.github.log.length;
    const recovery = sessions(ctx.fx);
    const run = await drive(ctx.fx, RECOVER, {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.error, run.stderr).toBeUndefined();
    expect(run.exitCode, run.stderr).toBe(0);
    const newSha = await git(worktreeOf(ctx.fx), 'rev-parse', 'HEAD');
    expect(newSha).not.toBe(ctx.approvedSha);
    // A fresh independent review ran after the validator correction.
    expect(recovery.calls.map((c) => c.role)).toEqual(['validator', 'pr-reviewer']);
    expect(recovery.calls[1]?.model).not.toBe('claude-sonnet-5-5');
    // The full gate ran again on the new round.
    expect(await fullGateRuns(ctx.fx)).toBeGreaterThan(gatesBefore);
    // Republished to the same PR: a push, no new pull request.
    const calls = ctx.github.log.slice(from);
    expect(calls).toContain('push');
    expect(calls).not.toContain('createPullRequest');
    expect(calls).toContain('requiredChecks');
    expect(ctx.github.merges).toEqual([{ number: PR_NUMBER, sha: newSha }]);

    const ledger = await readLedger(worktreeOf(ctx.fx));
    const tail = ledger.slice(ledger.findIndex((e) => e.from === 'awaiting_merge'));
    expect(tail.some((e) => e.from === 'blocked' && e.to === 'validating')).toBe(true);
    expect(tail.at(-1)).toMatchObject({ to: 'merged' });
    // A new round is recorded after round one.
    const rounds = ledger.map((e) => e.round).filter((r): r is number => typeof r === 'number');
    expect(Math.max(...rounds)).toBeGreaterThan(1);
  }, 10_000);

  it('AC3: a failing required CI on the new SHA refuses the merge (the old SHA evidence is stale)', async () => {
    const ctx = await awaitingMerge();
    // Every SHA without explicit checks now has a failing gate, including the recovery commit.
    ctx.github.state.defaultConclusion = 'failure';
    const recovery = sessions(ctx.fx);
    const run = await drive(ctx.fx, RECOVER, {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(ctx.github.merges).toHaveLength(0);
    const ledger = await readLedger(worktreeOf(ctx.fx));
    expect(ledger.some((e) => e.to === 'merged')).toBe(false);
  }, 10_000);

  it('AC3: a PR review bound to the old approved SHA is stale and does not reach merge', async () => {
    const ctx = await awaitingMerge();
    const recovery = sessions(ctx.fx, { 'pr-reviewer': { body: { head_sha: ctx.approvedSha } } });
    const run = await drive(ctx.fx, RECOVER, {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(ctx.github.merges).toHaveLength(0);
    const ledger = await readLedger(worktreeOf(ctx.fx));
    expect(ledger.some((e) => e.to === 'merged')).toBe(false);
  }, 10_000);
});
