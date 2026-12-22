import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BRANCH,
  bothLedgers,
  type ClaudeModels,
  CONFLICT_FILE,
  type Context,
  cleanup,
  conflictingDevelop,
  drive,
  events,
  git,
  head,
  issueUpdate,
  LEDGER,
  ledgerBytes,
  mergeDevelop,
  modelsYaml,
  PR_NUMBER,
  parents,
  readyBody,
  rechain,
  recordUpdate,
  reviewingFixture,
  SPEC,
  sessions,
  submitAt,
  writeFiles,
  writeResult,
} from './support.ts';

/** The update implementer (openai rail) and the claude PR reviewer share this model. */
const SHARED = 'fixture-shared-model';
const CLAUDE: ClaudeModels = {
  implementer: 'claude-fixture-implementer',
  validator: 'claude-fixture-validator',
  prReviewer: SHARED,
  large: 'claude-fixture-large',
};
const OPENAI: ClaudeModels = {
  implementer: SHARED,
  validator: 'gpt-fixture-validator',
  prReviewer: 'gpt-fixture-reviewer',
  large: 'gpt-fixture-large',
};

interface Green extends Context {
  reviewed: string;
  develop: string;
  merged: string;
}

/** Validation on V, then an accepted green update at M (state reviewing at M). */
async function greenUpdate(options: { models?: string; rail?: string[] } = {}): Promise<Green> {
  const ctx = await reviewingFixture(options.models ? { models: options.models } : {});
  const develop = await conflictingDevelop(ctx.fx);
  await ctx.tracker.setDevelop(develop);
  await recordUpdate(ctx);
  const packet = await issueUpdate(ctx, options.rail ?? []);
  await mergeDevelop(ctx.wt, develop);
  await writeResult(ctx.wt, packet, readyBody([CONFLICT_FILE]));
  const submitted = await submitAt(ctx);
  expect(submitted.code, submitted.stderr).toBe(0);
  const merged = await head(ctx.wt);
  expect(await parents(ctx.wt, merged)).toEqual([ctx.reviewed, develop]);
  expect((await events(ctx.wt)).at(-1)).toMatchObject({ to: 'reviewing', sha: merged });
  ctx.tracker.reset();
  return { ...ctx, develop, merged };
}

describe('SPEC-048 AC8: evidence and verification hold', () => {
  afterAll(cleanup);

  describe('M with its update evidence', () => {
    let ctx: Green;
    let result: Awaited<ReturnType<typeof drive>>;
    let roles: string[];
    beforeAll(async () => {
      ctx = await greenUpdate();
      const launched = sessions(ctx.fx);
      result = await drive(ctx.fx, [SPEC], {
        launcher: launched.launcher,
        transport: ctx.tracker.transport,
      });
      roles = launched.calls.map((call) => call.role);
    }, 120_000);

    it('AC8: publish, PR review and merge accept M without validation at M', async () => {
      expect(result.error, result.stderr).toBeUndefined();
      expect(result.exitCode, result.stderr).toBe(0);
      expect(roles).toEqual(['pr-reviewer']);
      expect(result.steps.map((s) => s.step)).toEqual(['publish', 'pr-reviewer', 'merge']);
      expect(ctx.tracker.merges).toEqual([{ number: PR_NUMBER, sha: ctx.merged }]);
    });
  });

  describe('a PR reviewer on the update implementer model', () => {
    let ctx: Green;
    let result: Awaited<ReturnType<typeof drive>>;
    let roles: string[];
    beforeAll(async () => {
      ctx = await greenUpdate({ models: modelsYaml(CLAUDE, OPENAI), rail: ['--rail', 'openai'] });
      const launched = sessions(ctx.fx);
      result = await drive(ctx.fx, [SPEC], {
        launcher: launched.launcher,
        transport: ctx.tracker.transport,
      });
      roles = launched.calls.map((call) => call.role);
    }, 120_000);

    it('AC8: is refused with exit 1 before its session, and nothing is merged', () => {
      expect(result.exitCode).toBe(1);
      expect(roles).not.toContain('pr-reviewer');
      expect(ctx.tracker.merges).toEqual([]);
      expect(`${result.stderr}\n${result.error ?? ''}`).toMatch(/pr-reviewer|fixture-shared-model/);
    });
  });

  describe('a commit after M', () => {
    let ctx: Green;
    let later: string;
    let result: Awaited<ReturnType<typeof drive>>;
    let roles: string[];
    beforeAll(async () => {
      ctx = await greenUpdate();
      await writeFiles(ctx.wt, { 'src/later.txt': 'a change after the update\n' });
      await git(ctx.wt, 'add', 'src/later.txt');
      await git(ctx.wt, 'commit', '-qm', `feat(${SPEC}): change after the update`);
      later = await head(ctx.wt);
      const launched = sessions(ctx.fx);
      result = await drive(ctx.fx, [SPEC], {
        launcher: launched.launcher,
        transport: ctx.tracker.transport,
      });
      roles = launched.calls.map((call) => call.role);
    }, 120_000);

    it('AC8: is refused with exit 1: the later head is neither reviewed nor merged', async () => {
      expect(result.exitCode).toBe(1);
      expect(roles).not.toContain('pr-reviewer');
      expect(ctx.tracker.merges).toEqual([]);
      expect(ctx.tracker.pushes.filter((p) => p.branch === BRANCH && p.sha === later)).toEqual([]);
    });
  });

  const forgeries: Array<{ name: string; forge: (ctx: Green) => Promise<void> }> = [
    {
      name: 'an update transition recorded by another role',
      forge: (ctx) =>
        rechain(ctx.wt, (list) => {
          const event = list.at(-2);
          expect(event).toMatchObject({ to: 'implementing', role: 'planner' });
          if (event) event.role = 'implementer';
        }),
    },
    {
      name: 'a reviewing outcome that is not a merge of its sha and D',
      forge: (ctx) =>
        rechain(ctx.wt, (list) => {
          const event = list.at(-1);
          expect(event).toMatchObject({ to: 'reviewing', sha: ctx.merged });
          if (event) event.sha = ctx.reviewed;
        }),
    },
  ];

  for (const forgery of forgeries) {
    describe(`a forged update event: ${forgery.name}`, () => {
      let ctx: Green;
      let before: [Buffer, Buffer];
      let result: Awaited<ReturnType<typeof drive>>;
      let launches: number;
      beforeAll(async () => {
        ctx = await greenUpdate();
        const genuine = await ledgerBytes(ctx.wt);
        const mainMatches = (await ledgerBytes(ctx.fx.dir)).equals(genuine);
        await forgery.forge(ctx);
        // Keep both ledgers consistent when they held the same events.
        if (mainMatches) await writeFile(join(ctx.fx.dir, LEDGER), await ledgerBytes(ctx.wt));
        before = await bothLedgers(ctx);
        const launched = sessions(ctx.fx);
        result = await drive(ctx.fx, [SPEC], {
          launcher: launched.launcher,
          transport: ctx.tracker.transport,
        });
        launches = launched.calls.length;
      }, 120_000);

      it('AC8: ledger verification refuses it: exit 1, no session, no push or merge', async () => {
        expect(result.exitCode).toBe(1);
        expect(launches).toBe(0);
        expect(ctx.tracker.pushes).toEqual([]);
        expect(ctx.tracker.merges).toEqual([]);
        expect(await bothLedgers(ctx)).toEqual(before);
      });
    });
  }
});
