import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedBody,
  bothLedgers,
  CONFLICT_FILE,
  type Context,
  cleanup,
  conflictingDevelop,
  drive,
  events,
  head,
  issueUpdate,
  type LedgerEvent,
  mergeDevelop,
  readyBody,
  recordUpdate,
  reviewingFixture,
  SPEC,
  sessions,
  statusOutsideCheckpoints,
  submitAt,
  writeResult,
} from './support.ts';

interface Case {
  name: string;
  /** Delivers in the spec checkout, submits, and returns the expected `sha` of the outcome. */
  record: (ctx: Context, develop: string) => Promise<string>;
  gate: boolean;
}

const cases: Case[] = [
  {
    name: 'an update delivery whose gate:full fails',
    gate: true,
    record: async (ctx, develop) => {
      const packet = await issueUpdate(ctx);
      await mergeDevelop(ctx.wt, develop);
      await writeResult(ctx.wt, packet, readyBody([CONFLICT_FILE]));
      const submitted = await submitAt(ctx, { GATE_EXIT: '1' });
      expect(submitted.code).toBe(1);
      return head(ctx.wt);
    },
  },
  {
    name: 'a BLOCKED result at base_sha',
    gate: false,
    record: async (ctx) => {
      const packet = await issueUpdate(ctx);
      expect(await head(ctx.wt)).toBe(packet.base_sha);
      // The fixture tracks the factory's own checkpoint file; every other path is clean.
      expect(await statusOutsideCheckpoints(ctx.wt)).toBe('');
      await writeResult(ctx.wt, packet, blockedBody);
      const submitted = await submitAt(ctx);
      expect(submitted.code).toBe(1);
      return packet.base_sha;
    },
  },
];

describe('SPEC-048 AC7: a red update blocks for implementation', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: Context;
      let develop: string;
      let outcomeSha: string;
      let blocked: LedgerEvent | undefined;
      let stopped: Awaited<ReturnType<typeof drive>>;
      let stoppedLaunches: number;
      let stoppedLedgers: [[Buffer, Buffer], [Buffer, Buffer]];
      let recovered: Awaited<ReturnType<typeof drive>>;
      let recoveredRoles: string[];
      let ledger: LedgerEvent[];

      beforeAll(async () => {
        ctx = await reviewingFixture();
        develop = await conflictingDevelop(ctx.fx);
        await ctx.tracker.setDevelop(develop);
        await recordUpdate(ctx);
        outcomeSha = await item.record(ctx, develop);
        blocked = (await events(ctx.wt)).at(-1);

        const before = await bothLedgers(ctx);
        const idle = sessions(ctx.fx);
        stopped = await drive(ctx.fx, [SPEC], {
          launcher: idle.launcher,
          transport: ctx.tracker.transport,
        });
        stoppedLaunches = idle.calls.length;
        stoppedLedgers = [before, await bothLedgers(ctx)];

        const recovery = sessions(ctx.fx);
        recovered = await drive(
          ctx.fx,
          [SPEC, '--recover', 'implementation', '--rail', 'validator=openai'],
          { launcher: recovery.launcher, transport: ctx.tracker.transport },
        );
        recoveredRoles = recovery.calls.map((call) => call.role);
        ledger = await events(ctx.wt);
      }, 150_000);

      it('AC7: the spec is blocked from implementing with the update, sha and last full-gate round', () => {
        expect(blocked).toMatchObject({
          from: 'implementing',
          to: 'blocked',
          sha: outcomeSha,
          round: 1,
          update: { develop_sha: develop, files: [CONFLICT_FILE] },
        });
        if (item.gate) expect(blocked).toMatchObject({ gate: 'gate:full', exit_code: 1 });
      });

      it('AC7: drive then stops with exit 1, no session and an unchanged ledger', () => {
        expect(stopped.exitCode).toBe(1);
        expect(stoppedLaunches).toBe(0);
        expect(stoppedLedgers[1]).toEqual(stoppedLedgers[0]);
      });

      it('AC7: --recover implementation leads to the next counted validation round', () => {
        expect(recovered.error, recovered.stderr).toBeUndefined();
        expect(recovered.exitCode, recovered.stderr).toBe(0);
        expect(recoveredRoles.slice(0, 2)).toEqual(['implementer', 'validator']);
        // The recovery leaves blocked for implementing (the spec names no failure class here).
        const recovery = ledger.findIndex((e) => e.from === 'blocked' && e.to === 'implementing');
        expect(recovery).toBeGreaterThan(ledger.indexOf(blocked as LedgerEvent));
        const validating = ledger.filter((e) => e.to === 'validating');
        expect(validating.map((e) => e.round)).toEqual([1, 2]);
        expect(ledger.at(-1)).toMatchObject({ to: 'merged' });
      });
    });
  }
});
