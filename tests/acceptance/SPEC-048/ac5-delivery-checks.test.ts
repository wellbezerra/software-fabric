import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_FILE,
  blockedBody,
  bothLedgers,
  CONFLICT_FILE,
  type Context,
  cleanup,
  conflictingDevelop,
  DEVELOP_ONLY,
  drive,
  events,
  gateLogs,
  git,
  head,
  issueUpdate,
  mergeDevelop,
  type Packet,
  parents,
  readyBody,
  recordUpdate,
  reviewingFixture,
  SPEC,
  sessions,
  statusOutsideCheckpoints,
  submitAt,
  writeFiles,
  writeResult,
} from './support.ts';

/** A message that starts with `update delivery`, possibly after a diagnostic prefix. */
const REFUSAL = /(^|\n|: )update delivery/;

interface Case {
  name: string;
  /** Builds the delivery in the spec checkout and returns the result fields. */
  deliver: (wt: string, develop: string) => Promise<Record<string, unknown>>;
}

const cases: Case[] = [
  {
    name: 'a plain commit, not a merge of base_sha and D',
    deliver: async (wt) => {
      await writeFiles(wt, { [CONFLICT_FILE]: 'resolved without a merge\n' });
      await git(wt, 'add', CONFLICT_FILE);
      await git(wt, 'commit', '-qm', `fix(${SPEC}): resolve the develop conflict`);
      return readyBody([CONFLICT_FILE]);
    },
  },
  {
    name: 'a merge that adds a change outside the writes',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop, {
        before: async (root) => {
          await writeFiles(root, { 'src/extra.txt': 'not part of the update\n' });
          await git(root, 'add', 'src/extra.txt');
        },
      });
      return readyBody([CONFLICT_FILE]);
    },
  },
  {
    name: "a merge that reverts develop's change outside the writes",
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop, {
        before: async (root) => {
          await git(root, 'rm', '-q', '-f', DEVELOP_ONLY);
        },
      });
      return readyBody([CONFLICT_FILE]);
    },
  },
  {
    name: 'a merge that changes the acceptance suite',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop, {
        before: async (root) => {
          await writeFiles(root, { [ACCEPTANCE_FILE]: '// weakened by the update\n' });
          await git(root, 'add', ACCEPTANCE_FILE);
        },
      });
      return readyBody([CONFLICT_FILE]);
    },
  },
  {
    name: 'a correct merge that declares a deviation',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop);
      return {
        ...readyBody([CONFLICT_FILE]),
        deviations: [{ path: CONFLICT_FILE, reason: 'fixture deviation' }],
      };
    },
  },
  {
    name: 'a merge whose message is not Conventional Commits',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop, { message: 'Merge develop into the spec branch' });
      return readyBody([CONFLICT_FILE]);
    },
  },
  {
    name: 'BLOCKED with HEAD moved',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop);
      return blockedBody;
    },
  },
  {
    name: 'BLOCKED with a merge in progress',
    deliver: async (wt, develop) => {
      await mergeDevelop(wt, develop, { commit: false });
      return blockedBody;
    },
  },
];

/** A spec in the update state with its update packet issued; each case gets its own. */
async function updateState(): Promise<{ ctx: Context; develop: string; packet: Packet }> {
  const ctx = await reviewingFixture();
  const develop = await conflictingDevelop(ctx.fx);
  await ctx.tracker.setDevelop(develop);
  await recordUpdate(ctx);
  const packet = await issueUpdate(ctx);
  expect(packet.base_sha).toBe(await head(ctx.wt));
  return { ctx, develop, packet };
}

describe('SPEC-048 AC5: the delivery is checked against its parents (submit)', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let ctx: Context;
      let ledgersBefore: [Buffer, Buffer];
      let gatesBefore: string[];
      let refused: Awaited<ReturnType<typeof submitAt>>;

      beforeAll(async () => {
        const state = await updateState();
        ctx = state.ctx;
        const fields = await item.deliver(ctx.wt, state.develop);
        await writeResult(ctx.wt, state.packet, fields);
        ledgersBefore = await bothLedgers(ctx);
        gatesBefore = await gateLogs(ctx);
        refused = await submitAt(ctx);
      }, 90_000);

      it(`AC5: refuses ${item.name} with exit 1 and an update delivery message`, () => {
        expect(refused.code, refused.stdout).toBe(1);
        expect(refused.stderr).toMatch(REFUSAL);
      });

      it('AC5: no gate ran and neither ledger changed', async () => {
        expect(await bothLedgers(ctx)).toEqual(ledgersBefore);
        expect(await gateLogs(ctx)).toEqual(gatesBefore);
      });
    });
  }

  describe('a merge of base_sha and D that resolves only the update files', () => {
    let ctx: Context;
    let develop: string;
    let packet: Packet;
    let merged: string;
    let accepted: Awaited<ReturnType<typeof submitAt>>;

    beforeAll(async () => {
      ({ ctx, develop, packet } = await updateState());
      await mergeDevelop(ctx.wt, develop);
      merged = await head(ctx.wt);
      await writeResult(ctx.wt, packet, readyBody([CONFLICT_FILE]));
      accepted = await submitAt(ctx);
    }, 90_000);

    it('AC5: the delivery is a clean merge commit with parents base_sha then D', async () => {
      expect(await parents(ctx.wt, merged)).toEqual([packet.base_sha, develop]);
      expect(await statusOutsideCheckpoints(ctx.wt)).toBe('');
    });

    it('AC5: it is accepted and recorded as implementing to reviewing', async () => {
      expect(accepted.code, accepted.stderr).toBe(0);
      expect((await events(ctx.wt)).at(-1)).toMatchObject({
        from: 'implementing',
        to: 'reviewing',
        sha: merged,
        gate: 'gate:full',
        exit_code: 0,
        update: { develop_sha: develop, files: [CONFLICT_FILE] },
      });
    });
  });
});

describe('SPEC-048 AC5: the delivery is checked against its parents (run, through drive)', () => {
  afterAll(cleanup);

  let ctx: Context;
  let ledgersBefore: [Buffer, Buffer];
  let gatesBefore: string[];
  let result: Awaited<ReturnType<typeof drive>>;

  beforeAll(async () => {
    ctx = await reviewingFixture();
    const develop = await conflictingDevelop(ctx.fx);
    await ctx.tracker.setDevelop(develop);
    await recordUpdate(ctx);
    ledgersBefore = await bothLedgers(ctx);
    gatesBefore = await gateLogs(ctx);
    const launched = sessions(ctx.fx, {
      update: async (wt) => {
        await writeFiles(wt, { [CONFLICT_FILE]: 'resolved without a merge\n' });
        await git(wt, 'add', CONFLICT_FILE);
        await git(wt, 'commit', '-qm', `fix(${SPEC}): resolve the develop conflict`);
        return readyBody([CONFLICT_FILE]);
      },
    });
    result = await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
    });
  }, 90_000);

  it('AC5: a non-merge update session is refused with exit 1 and an update delivery message', () => {
    expect(result.exitCode).toBe(1);
    expect(`${result.stderr}\n${result.error ?? ''}`).toMatch(REFUSAL);
  });

  it('AC5: no gate ran and neither ledger changed', async () => {
    expect(await bothLedgers(ctx)).toEqual(ledgersBefore);
    expect(await gateLogs(ctx)).toEqual(gatesBefore);
    expect(ctx.tracker.merges).toEqual([]);
  });
});
