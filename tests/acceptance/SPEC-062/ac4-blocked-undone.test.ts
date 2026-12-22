import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  blockedBody,
  CONFLICT_FILE,
  cleanup,
  drive,
  events,
  expectCleanAtBase,
  type LedgerEvent,
  recordedUpdate,
  SPEC,
  sessions,
  type UpdateCtx,
  writeFiles,
} from './support.ts';

describe('SPEC-062 AC4: the factory undoes the merge of a BLOCKED session', () => {
  afterAll(cleanup);

  let ctx: UpdateCtx;
  let before: LedgerEvent[];
  let after: LedgerEvent[];
  let launches: number;
  let result: Awaited<ReturnType<typeof drive>>;

  beforeAll(async () => {
    ctx = await recordedUpdate();
    before = await events(ctx.wt);
    const launched = sessions(ctx.fx, {
      update: async (wt) => {
        await writeFiles(wt, { [CONFLICT_FILE]: 'a partial resolution\n' });
        return blockedBody;
      },
    });
    result = await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
      maxSteps: 1,
    });
    launches = launched.calls.length;
    after = await events(ctx.wt);
  }, 180_000);

  it('AC4: drive exits 1 after the session', () => {
    expect(launches).toBe(1);
    expect(result.exitCode).toBe(1);
  });

  it('AC4: the ledger goes from implementing to blocked with the update and sha base_sha', () => {
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toMatchObject({
      from: 'implementing',
      to: 'blocked',
      sha: ctx.base,
      update: { develop_sha: ctx.develop, files: [CONFLICT_FILE] },
    });
  });

  it('AC4: the checkout is clean at base_sha with no merge in progress', async () => {
    await expectCleanAtBase(ctx);
  });
});
