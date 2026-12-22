import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_FILE,
  bothLedgers,
  type Context,
  cleanup,
  developCommit,
  drive,
  head,
  reviewingFixture,
  SPEC,
  sessions,
} from './support.ts';

/** A SHA that no object in the fixture repository has. */
const MISSING = '0123456789abcdef0123456789abcdef01234567';

interface Case {
  name: string;
  develop: (ctx: Context) => Promise<string>;
  message: (develop: string) => string;
}

const cases: Case[] = [
  {
    // The fixture spec's Expected files are only `src/**`; the validator's committed acceptance
    // file is outside them, and develop adds the same path with other content.
    name: 'a conflict on a path outside the Expected files',
    develop: (ctx) => developCommit(ctx.fx, { [ACCEPTANCE_FILE]: '// develop side\n' }),
    message: (develop) =>
      `${SPEC} conflicts with develop ${develop} outside its Expected files: ${ACCEPTANCE_FILE}; the owner decides the scope`,
  },
  {
    name: 'a develop head missing from the local repository',
    develop: async () => MISSING,
    message: (develop) => `develop head ${develop} is not in the local repository; fetch develop`,
  },
];

describe('SPEC-048 AC4: out-of-scope or missing develop stops', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: Context;
      let develop: string;
      let ledgersBefore: [Buffer, Buffer];
      let headBefore: string;
      let result: Awaited<ReturnType<typeof drive>>;
      let launches: number;

      beforeAll(async () => {
        ctx = await reviewingFixture();
        develop = await item.develop(ctx);
        await ctx.tracker.setDevelop(develop);
        ctx.tracker.reset();
        ledgersBefore = await bothLedgers(ctx);
        headBefore = await head(ctx.wt);
        const launched = sessions(ctx.fx);
        result = await drive(ctx.fx, [SPEC], {
          launcher: launched.launcher,
          transport: ctx.tracker.transport,
        });
        launches = launched.calls.length;
      }, 90_000);

      it('AC4: drive exits 1 with the stated message', () => {
        expect(result.exitCode).toBe(1);
        expect(`${result.stderr}\n${result.error ?? ''}`).toContain(item.message(develop));
      });

      it('AC4: no session, push or merge, and no update step', () => {
        expect(launches).toBe(0);
        expect(ctx.tracker.pushes).toEqual([]);
        expect(ctx.tracker.merges).toEqual([]);
        expect(result.steps.filter((s) => s.step === 'update' && s.exit_code === 0)).toEqual([]);
      });

      it('AC4: the ledgers and the spec head are unchanged', async () => {
        expect(await bothLedgers(ctx)).toEqual(ledgersBefore);
        expect(await head(ctx.wt)).toBe(headBefore);
      });
    });
  }
});
