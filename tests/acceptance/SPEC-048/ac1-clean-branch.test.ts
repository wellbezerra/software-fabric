import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  DEVELOP_ONLY,
  developCommit,
  drive,
  events,
  type Fixture,
  openFixture,
  SPEC,
  sessions,
  type Tracker,
  tracked,
  worktreeOf,
} from './support.ts';

const STEPS = ['implementer', 'validator', 'publish', 'pr-reviewer', 'merge'];

describe('SPEC-048 AC1: a clean branch changes nothing', () => {
  afterAll(cleanup);

  const cases: Array<{ name: string; advance: boolean }> = [
    { name: 'develop advanced on other files', advance: true },
    { name: 'no remote develop', advance: false },
  ];

  for (const item of cases) {
    describe(item.name, () => {
      let fx: Fixture;
      let tracker: Tracker;
      let result: Awaited<ReturnType<typeof drive>>;
      let roles: string[];

      beforeAll(async () => {
        fx = await openFixture();
        tracker = tracked();
        if (item.advance) {
          const develop = await developCommit(fx, { [DEVELOP_ONLY]: 'develop only\n' });
          await tracker.setDevelop(develop);
          expect(await tracker.branchHead('develop')).toBe(develop);
        } else {
          expect(await tracker.branchHead('develop')).toBeNull();
        }
        const launched = sessions(fx);
        result = await drive(fx, [SPEC], {
          launcher: launched.launcher,
          transport: tracker.transport,
        });
        roles = launched.calls.map((call) => call.role);
      }, 60_000);

      it('AC1: the steps are implementer, validator, publish, pr-reviewer, merge', () => {
        expect(result.error, result.stderr).toBeUndefined();
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.steps.map((step) => step.step)).toEqual(STEPS);
        expect(result.steps.every((step) => step.exit_code === 0)).toBe(true);
        expect(result.steps.at(-1)?.state_after).toBe('merged');
        expect(roles).toEqual(['implementer', 'validator', 'pr-reviewer']);
      });

      it('AC1: no ledger event carries update', async () => {
        const ledger = await events(worktreeOf(fx));
        expect(ledger.at(-1)).toMatchObject({ to: 'merged' });
        expect(ledger.filter((event) => 'update' in event)).toEqual([]);
        expect(await events(fx.dir).then((list) => list.filter((e) => 'update' in e))).toEqual([]);
      });
    });
  }
});
