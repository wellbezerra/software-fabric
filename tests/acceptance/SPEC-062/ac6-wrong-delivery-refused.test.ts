import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bothLedgers,
  CONFLICT_FILE,
  cleanup,
  drive,
  expectCleanAtBase,
  gateLogs,
  git,
  type Packet,
  readyBody,
  recordedUpdate,
  resolveListed,
  SPEC,
  SUBJECT_PREFIX,
  sessions,
  type UpdateCtx,
  writeFiles,
} from './support.ts';

const EXTRA = 'src/extra.txt';

interface Case {
  name: string;
  update: (wt: string, packet: Packet) => Promise<Record<string, unknown>>;
  /** Text the refusal must also contain, beyond `update delivery`. */
  message?: string;
}

const cases: Case[] = [
  {
    name: '(a) git merge --quit and a commit, which is then no merge',
    update: async (wt, packet) => {
      await git(wt, 'merge', '--quit');
      return readyBody(await resolveListed(wt, packet));
    },
  },
  {
    name: '(b) a merge commit with the subject fix(SPEC-NNN): resolve conflict',
    update: async (wt, packet) =>
      readyBody(await resolveListed(wt, packet, { commit: `fix(${SPEC}): resolve conflict` })),
    message: `update delivery commit subject must start with "${SUBJECT_PREFIX}"`,
  },
  {
    name: '(c) a merge commit that also adds a path outside the update files',
    update: async (wt, packet) => {
      const files = await resolveListed(wt, packet, { commit: false });
      await writeFiles(wt, { [EXTRA]: 'not part of the update\n' });
      await git(wt, 'add', EXTRA);
      await git(wt, 'commit', '-qm', `chore(${SPEC}): merge develop into the spec branch`);
      return readyBody(files);
    },
  },
  {
    name: '(d) the commit of AC2 and then an uncommitted change',
    update: async (wt, packet) => {
      const files = await resolveListed(wt, packet);
      await writeFiles(wt, { [CONFLICT_FILE]: 'changed after the commit\n' });
      return readyBody(files);
    },
  },
];

describe('SPEC-062 AC6: a wrong delivery is still refused', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: UpdateCtx;
      let ledgersBefore: [Buffer, Buffer];
      let gatesBefore: string[];
      let launches: number;
      let result: Awaited<ReturnType<typeof drive>>;

      beforeAll(async () => {
        ctx = await recordedUpdate();
        ledgersBefore = await bothLedgers(ctx);
        gatesBefore = await gateLogs(ctx);
        const launched = sessions(ctx.fx, { update: item.update });
        result = await drive(ctx.fx, [SPEC], {
          launcher: launched.launcher,
          transport: ctx.tracker.transport,
          maxSteps: 1,
        });
        launches = launched.calls.length;
      }, 180_000);

      it('AC6: drive exits 1 with an update delivery message', () => {
        expect(launches).toBe(1);
        expect(result.exitCode).toBe(1);
        const message = `${result.stderr}\n${result.error ?? ''}`;
        expect(message).toContain('update delivery');
        if (item.message) expect(message).toContain(item.message);
      });

      it('AC6: no gate ran and no ledger changed', async () => {
        expect(await gateLogs(ctx)).toEqual(gatesBefore);
        expect(await bothLedgers(ctx)).toEqual(ledgersBefore);
        expect(ctx.tracker.merges).toEqual([]);
      });

      it('AC6: the checkout is clean at base_sha with no merge in progress', async () => {
        await expectCleanAtBase(ctx);
      });
    });
  }
});
