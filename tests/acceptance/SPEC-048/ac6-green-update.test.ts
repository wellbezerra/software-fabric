import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BRANCH,
  CONFLICT_FILE,
  type Context,
  cleanup,
  conflictingDevelop,
  drive,
  events,
  gateLogs,
  head,
  type LedgerEvent,
  PR_NUMBER,
  parents,
  reviewingFixture,
  type Session,
  SPEC,
  sessions,
} from './support.ts';

/** From awaiting_merge with an open PR at V, develop conflicts and drive runs to merged. */
describe('SPEC-048 AC6: a green update returns to review', () => {
  afterAll(cleanup);

  let ctx: Context;
  let reviewed: string;
  let develop: string;
  let merged: string;
  let fullGatesBefore: number;
  let ledger: LedgerEvent[];
  let result: Awaited<ReturnType<typeof drive>>;
  let calls: Session[];

  beforeAll(async () => {
    const start = await reviewingFixture();
    ctx = start;
    reviewed = start.reviewed;
    const setup = await drive(ctx.fx, [SPEC], {
      launcher: sessions(ctx.fx).launcher,
      transport: ctx.tracker.transport,
      maxSteps: 2,
    });
    expect(
      setup.steps.map((s) => s.step),
      setup.stderr,
    ).toEqual(['publish', 'pr-reviewer']);
    expect(await ctx.tracker.pull(PR_NUMBER)).toMatchObject({ headSha: reviewed, state: 'open' });
    develop = await conflictingDevelop(ctx.fx);
    await ctx.tracker.setDevelop(develop);
    ctx.tracker.reset();
    fullGatesBefore = (await gateLogs(ctx))
      .join('')
      .split('\n')
      .filter((l) => l === 'full').length;
    const launched = sessions(ctx.fx);
    calls = launched.calls;
    result = await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
    });
    merged = await head(ctx.wt);
    ledger = await events(ctx.wt);
  }, 120_000);

  it('AC6: drive goes update, implementer, publish, pr-reviewer, merge with no validator session', () => {
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.steps.map((s) => s.step)).toEqual([
      'update',
      'implementer',
      'publish',
      'pr-reviewer',
      'merge',
    ]);
    expect(calls.map((call) => call.role)).toEqual(['implementer', 'pr-reviewer']);
    expect(result.steps.at(-1)?.state_after).toBe('merged');
  });

  it('AC6: M is a merge of the reviewed head and D', async () => {
    expect(await parents(ctx.wt, merged)).toEqual([reviewed, develop]);
  });

  it('AC6: gate:full ran at M and reviewing keeps the earlier round', () => {
    const outcome = ledger.find(
      (event) => event.from === 'implementing' && event.update !== undefined,
    );
    expect(outcome).toMatchObject({
      to: 'reviewing',
      gate: 'gate:full',
      exit_code: 0,
      sha: merged,
      round: 1,
      update: { develop_sha: develop, files: [CONFLICT_FILE] },
    });
    expect(ledger.filter((event) => event.to === 'validating')).toHaveLength(1);
  });

  it('AC6: the gate log shows one more full gate', async () => {
    const full = (await gateLogs(ctx))
      .join('')
      .split('\n')
      .filter((l) => l === 'full').length;
    expect(full).toBeGreaterThan(fullGatesBefore);
  });

  it('AC6: M is pushed to the same PR, reviewed and merged', async () => {
    expect(ctx.tracker.pushes).toContainEqual({ branch: BRANCH, sha: merged });
    expect(ctx.tracker.log).not.toContain('createPullRequest');
    const review = calls.find((call) => call.role === 'pr-reviewer');
    expect(review?.packet.base_sha).toBe(merged);
    expect(ctx.tracker.merges).toEqual([{ number: PR_NUMBER, sha: merged }]);
    expect(await ctx.tracker.pull(PR_NUMBER)).toMatchObject({
      headSha: merged,
      merged: true,
      mergeSha: merged,
    });
    expect(ledger.at(-1)).toMatchObject({ to: 'merged', pr: PR_NUMBER });
  });
});
