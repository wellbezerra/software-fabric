import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedBody,
  CONFLICT_FILE,
  cleanup,
  DEVELOP_ONLY,
  drive,
  launchState,
  recordedUpdate,
  SPEC,
  STRAY,
  sessions,
  type UpdateCtx,
  writeFiles,
} from './support.ts';

type State = Awaited<ReturnType<typeof launchState>>;

interface Case {
  name: string;
  prepare: (ctx: UpdateCtx) => Promise<void>;
}

const cases: Case[] = [
  { name: '(a) a clean checkout', prepare: async () => {} },
  {
    name: '(b) a changed listed file, an altered develop-only file and an untracked file',
    prepare: async (ctx) => {
      await writeFiles(ctx.wt, {
        [CONFLICT_FILE]: 'changed in the checkout before the session\n',
        [DEVELOP_ONLY]: 'an altered copy, not the one develop has\n',
        [STRAY]: 'an untracked file\n',
      });
    },
  },
];

describe('SPEC-062 AC1: the session starts inside the merge', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: UpdateCtx;
      let seen: State | undefined;
      let launches: number;
      let result: Awaited<ReturnType<typeof drive>>;

      beforeAll(async () => {
        ctx = await recordedUpdate();
        await item.prepare(ctx);
        const launched = sessions(ctx.fx, {
          update: async (wt) => {
            seen = await launchState(wt, ctx.develop);
            return blockedBody;
          },
        });
        result = await drive(ctx.fx, [SPEC], {
          launcher: launched.launcher,
          transport: ctx.tracker.transport,
          maxSteps: 1,
        });
        launches = launched.calls.length;
      }, 180_000);

      it('AC1: drive launches the update session', () => {
        expect(launches, `${result.stderr}\n${result.error ?? ''}`).toBe(1);
        expect(seen).toBeDefined();
      });

      it('AC1: HEAD is base_sha and MERGE_HEAD is D', () => {
        expect(seen?.head).toBe(ctx.base);
        expect(seen?.mergeHead).toBe(ctx.develop);
      });

      it('AC1: only the update files are unmerged, with conflict markers', () => {
        expect(seen?.unmerged).toEqual([CONFLICT_FILE]);
        expect(seen?.conflictText).toContain('<<<<<<<');
        expect(seen?.conflictText).toContain('>>>>>>>');
      });

      it('AC1: the develop-only file is staged and on disk as in D', () => {
        expect(seen?.developOnlyIndex).toBe(`100644 ${seen?.developOnlyBlob} 0\t${DEVELOP_ONLY}`);
        expect(seen?.developOnlyDisk).toBe('develop only\n');
      });

      it('AC1: no untracked file is left in the checkout', () => {
        expect(seen?.strayExists).toBe(false);
      });
    });
  }
});
