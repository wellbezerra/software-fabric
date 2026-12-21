import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCEPTANCE,
  type AwaitingMerge,
  awaitingMerge,
  cleanup,
  countingSync,
  type DriveRun,
  drive,
  ledgerBytes,
  mentions,
  PR_NUMBER,
  RECOVER,
  readLedger,
  sessions,
  testBlocks,
  worktreeOf,
} from './support.ts';

describe('SPEC-041 AC1: reopen only with matching evidence', () => {
  afterAll(cleanup);

  let ctx: AwaitingMerge;
  let run: DriveRun;
  let recovery: ReturnType<typeof sessions>;
  let after: Record<string, unknown>[];
  let bytes: Buffer;
  let syncCalls = 0;

  beforeAll(async () => {
    ctx = await awaitingMerge();
    recovery = sessions(ctx.fx);
    const sync = countingSync();
    run = await drive(ctx.fx, RECOVER, {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
      sync: sync.sync,
    });
    syncCalls = sync.counter.calls;
    bytes = await ledgerBytes(worktreeOf(ctx.fx));
    after = await readLedger(worktreeOf(ctx.fx));
  }, 60_000);

  it('AC1: the original round-one ledger is kept byte for byte as a prefix', () => {
    expect(run.error, run.stderr).toBeUndefined();
    expect(bytes.length).toBeGreaterThan(ctx.prefix.length);
    expect(bytes.subarray(0, ctx.prefix.length).equals(ctx.prefix)).toBe(true);
  });

  it('AC1: exactly one awaiting_merge → blocked test event is appended right after the prefix, bound to PR #42 and the approved SHA', async () => {
    const before = (await readLedgerFrom(ctx.prefix)).length;
    const appended = after.slice(before);
    expect(appended[0]).toMatchObject({ from: 'awaiting_merge', to: 'blocked', failure: 'test' });
    const blocks = testBlocks(after);
    expect(blocks).toHaveLength(1);
    expect(mentions(blocks[0], ctx.approvedSha)).toBe(true);
    expect(mentions(blocks[0], PR_NUMBER)).toBe(true);
  });

  it('AC1: the block precedes the blind validator: the validator launches with the block already recorded', () => {
    const first = recovery.launches[0];
    expect(first?.role).toBe('validator');
    const atLaunch = (first?.ledger ?? '')
      .trim()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(testBlocks(atLaunch)).toHaveLength(1);
    const blockIndex = after.findIndex((e) => e.from === 'awaiting_merge' && e.to === 'blocked');
    const reopenIndex = after.findIndex(
      (e) => e.from === 'blocked' && e.to === 'validating' && e.failure === 'test',
    );
    expect(blockIndex).toBeGreaterThanOrEqual(0);
    expect(reopenIndex).toBeGreaterThan(blockIndex);
  });

  it("AC1: the validator packet is blind and writes only the spec's acceptance path, on a model other than round one's", () => {
    const packet = recovery.launches[0]?.packet;
    expect(packet?.role).toBe('validator');
    expect(packet?.writes.length).toBeGreaterThan(0);
    for (const path of packet?.writes ?? []) expect(path.startsWith(ACCEPTANCE)).toBe(true);
    for (const path of packet?.reads ?? []) {
      expect(path.startsWith('src/')).toBe(false);
      expect(path.startsWith('scripts/')).toBe(false);
    }
    expect(packet?.model).toBe('gpt-6-luna');
    expect(packet?.base_sha).toBe(ctx.approvedSha);
  });

  it('AC1: the recovery syncs the Project and continues through ordinary blocked test recovery', () => {
    expect(syncCalls).toBeGreaterThan(0);
    expect(recovery.calls.map((c) => c.role)).toEqual(['validator', 'pr-reviewer']);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(after.at(-1)).toMatchObject({ to: 'merged' });
  });
});

async function readLedgerFrom(bytes: Buffer) {
  const text = bytes.toString('utf8').trim();
  return text === '' ? [] : text.split('\n');
}
