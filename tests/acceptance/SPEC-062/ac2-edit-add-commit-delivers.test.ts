import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFLICT_FILE,
  cleanup,
  drive,
  events,
  goodUpdate,
  type LedgerEvent,
  PR_NUMBER,
  parents,
  recordedUpdate,
  SPEC,
  sessions,
  type UpdateCtx,
} from './support.ts';

describe('SPEC-062 AC2: edit, add and commit deliver the update', () => {
  afterAll(cleanup);

  let ctx: UpdateCtx;
  let result: Awaited<ReturnType<typeof drive>>;
  let ledger: LedgerEvent[];

  beforeAll(async () => {
    ctx = await recordedUpdate();
    const launched = sessions(ctx.fx, { update: goodUpdate });
    result = await drive(ctx.fx, [SPEC], {
      launcher: launched.launcher,
      transport: ctx.tracker.transport,
    });
    ledger = await events(ctx.wt);
  }, 180_000);

  it('AC2: drive runs implementer, publish, pr-reviewer and merge', () => {
    expect(
      result.steps.map((s) => s.step),
      `${result.stderr}\n${result.error ?? ''}`,
    ).toEqual(['implementer', 'publish', 'pr-reviewer', 'merge']);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.steps.at(-1)?.state_after).toBe('merged');
  });

  it('AC2: the merged commit has parents base_sha then D', async () => {
    expect(ctx.tracker.merges).toHaveLength(1);
    const merged = ctx.tracker.merges[0]?.sha as string;
    expect(await parents(ctx.wt, merged)).toEqual([ctx.base, ctx.develop]);
  });

  it('AC2: the ledger records the update delivery and the merge', () => {
    const merged = ctx.tracker.merges[0]?.sha;
    expect(
      ledger.find((event) => event.from === 'implementing' && event.update !== undefined),
    ).toMatchObject({
      to: 'reviewing',
      sha: merged,
      update: { develop_sha: ctx.develop, files: [CONFLICT_FILE] },
    });
    expect(ledger.at(-1)).toMatchObject({ to: 'merged', pr: PR_NUMBER });
  });
});
