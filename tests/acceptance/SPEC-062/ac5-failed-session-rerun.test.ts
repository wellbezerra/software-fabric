import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bothLedgers,
  CONFLICT_FILE,
  cleanup,
  drive,
  goodUpdate,
  head,
  merging,
  type Packet,
  readyBody,
  recordedUpdate,
  resolveListed,
  SPEC,
  STRAY,
  sessions,
  statusOutsideCheckpoints,
  type UpdateCtx,
  writeFiles,
} from './support.ts';

interface Case {
  name: string;
  update: (wt: string, packet: Packet) => Promise<Record<string, unknown>>;
}

const cases: Case[] = [
  {
    name: '(a) a crash with a listed file half resolved and an untracked file',
    update: async (wt) => {
      await writeFiles(wt, {
        [CONFLICT_FILE]: 'half resolved\n<<<<<<< HEAD\nspec side\n',
        [STRAY]: 'left behind by the crash\n',
      });
      throw new Error('acceptance fixture: the session crashed');
    },
  },
  {
    name: '(b) a crash after the commit',
    update: async (wt, packet) => {
      await resolveListed(wt, packet);
      throw new Error('acceptance fixture: the session crashed after its commit');
    },
  },
  {
    name: '(c) READY without a commit',
    update: async (_wt, packet) => readyBody(packet.update?.files ?? []),
  },
];

describe('SPEC-062 AC5: a failed update session can be rerun', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: UpdateCtx;
      let ledgersBefore: [Buffer, Buffer];
      let ledgersAfter: [Buffer, Buffer];
      let first: Awaited<ReturnType<typeof drive>>;
      let firstState: { head: string; merge: string | null; status: string };
      let second: Awaited<ReturnType<typeof drive>>;

      beforeAll(async () => {
        ctx = await recordedUpdate();
        ledgersBefore = await bothLedgers(ctx);
        first = await drive(ctx.fx, [SPEC], {
          launcher: sessions(ctx.fx, { update: item.update }).launcher,
          transport: ctx.tracker.transport,
          maxSteps: 1,
        });
        ledgersAfter = await bothLedgers(ctx);
        firstState = {
          head: await head(ctx.wt),
          merge: await merging(ctx.wt),
          status: await statusOutsideCheckpoints(ctx.wt),
        };
        second = await drive(ctx.fx, [SPEC], {
          launcher: sessions(ctx.fx, { update: goodUpdate }).launcher,
          transport: ctx.tracker.transport,
          maxSteps: 1,
        });
      }, 240_000);

      it('AC5: the first run exits 1 and changes no ledger', () => {
        expect(first.exitCode).toBe(1);
        expect(ledgersAfter).toEqual(ledgersBefore);
      });

      it('AC5: the first run leaves the checkout clean at base_sha with no merge', () => {
        expect(firstState).toEqual({ head: ctx.base, merge: null, status: '' });
      });

      it('AC5: the rerun with a good session reaches reviewing', () => {
        expect(
          second.steps.map((s) => s.step),
          `${second.stderr}\n${second.error ?? ''}`,
        ).toEqual(['implementer']);
        expect(second.steps.at(-1)?.state_after).toBe('reviewing');
      });
    });
  }
});
