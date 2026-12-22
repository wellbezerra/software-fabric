import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFLICT_FILE,
  type Context,
  checkoutState,
  cleanup,
  conflictingDevelop,
  drive,
  events,
  git,
  PR_NUMBER,
  reviewingFixture,
  SPEC,
  sessions,
} from './support.ts';

interface Case {
  name: string;
  /** Setup steps after reviewing: 0 stays in reviewing, 2 adds publish and pr-reviewer. */
  extra: number;
  state: string;
}

const cases: Case[] = [
  { name: 'a spec in reviewing (drive reaches publish)', extra: 0, state: 'reviewing' },
  {
    name: 'a spec in awaiting_merge with an open PR (drive reaches merge)',
    extra: 2,
    state: 'awaiting_merge',
  },
];

describe('SPEC-048 AC2: a conflict records an update', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: Context;
      let develop: string;
      let before: Awaited<ReturnType<typeof checkoutState>>;
      let worktreesBefore: string;
      let eventsBefore: number;
      let result: Awaited<ReturnType<typeof drive>>;
      let launches: number;

      beforeAll(async () => {
        const reviewing = await reviewingFixture();
        ctx = reviewing;
        if (item.extra > 0) {
          const setup = await drive(ctx.fx, [SPEC], {
            launcher: sessions(ctx.fx).launcher,
            transport: ctx.tracker.transport,
            maxSteps: item.extra,
          });
          expect(
            setup.steps.map((s) => s.step),
            setup.stderr,
          ).toEqual(['publish', 'pr-reviewer']);
          expect(setup.steps.at(-1)?.state_after).toBe('awaiting_merge');
          const pull = await ctx.tracker.pull(PR_NUMBER);
          expect(pull).toMatchObject({ state: 'open', merged: false });
        }
        develop = await conflictingDevelop(ctx.fx);
        await ctx.tracker.setDevelop(develop);
        ctx.tracker.reset();
        before = await checkoutState(ctx.wt);
        worktreesBefore = await git(ctx.fx.dir, 'worktree', 'list', '--porcelain');
        eventsBefore = (await events(ctx.wt)).length;
        const launched = sessions(ctx.fx);
        result = await drive(ctx.fx, [SPEC], {
          launcher: launched.launcher,
          transport: ctx.tracker.transport,
          maxSteps: 1,
        });
        launches = launched.calls.length;
      }, 90_000);

      it('AC2: drive prints step update with state_after implementing, as its first step', () => {
        expect(result.steps.length, result.stderr).toBeGreaterThanOrEqual(1);
        expect(result.steps[0]).toMatchObject({
          spec: SPEC,
          step: 'update',
          role: 'orchestrator',
          tool: 'factory',
          state_before: item.state,
          state_after: 'implementing',
          exit_code: 0,
        });
        expect(launches).toBe(0);
      });

      it('AC2: nothing was pushed or merged before the update', () => {
        expect(ctx.tracker.log).toContain('branchHead');
        expect(ctx.tracker.pushes).toEqual([]);
        expect(ctx.tracker.merges).toEqual([]);
        expect(ctx.tracker.log).not.toContain('push');
        expect(ctx.tracker.log).not.toContain('merge');
        expect(ctx.tracker.log).not.toContain('createPullRequest');
      });

      it('AC2: the ledger gains one update event with D and the conflicting file', async () => {
        const ledger = await events(ctx.wt);
        expect(ledger).toHaveLength(eventsBefore + 1);
        expect(ledger.at(-1)).toMatchObject({
          from: item.state,
          to: 'implementing',
          role: 'planner',
          model: 'factory',
          tool: 'factory',
          sha: before.head,
          update: { develop_sha: develop, files: [CONFLICT_FILE] },
        });
      });

      it('AC2: the spec checkout is unchanged: HEAD, index, status, no merge in progress', async () => {
        const after = await checkoutState(ctx.wt);
        expect(after).toEqual(before);
        expect(after.merging).toBe(false);
        expect(await git(ctx.fx.dir, 'worktree', 'list', '--porcelain')).toBe(worktreesBefore);
      });
    });
  }
});
