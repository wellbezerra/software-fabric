import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  type AwaitingMerge,
  awaitingMerge,
  cleanup,
  commitFiles,
  drive,
  failedGate,
  git,
  ledgerBytes,
  RECOVER,
  SPEC,
  sessions,
  unsafeChecks,
  WRITES,
  worktreeOf,
} from './support.ts';

const DRAFT = `docs/specs/${SPEC}-factory-drive.md`;

// One fixture in awaiting_merge with a failed trusted gate; each case sets one unsafe condition,
// asserts the refusal, then restores the safe evidence. A refusal must leave everything unchanged.
describe('SPEC-041 AC2: refuse unsafe or stale recovery', () => {
  let ctx: AwaitingMerge;
  let mainLedger: Buffer;

  beforeAll(async () => {
    ctx = await awaitingMerge();
    mainLedger = await ledgerBytes(ctx.fx.dir);
  }, 60_000);

  afterAll(cleanup);

  afterEach(async () => {
    const wt = worktreeOf(ctx.fx);
    await rm(join(wt, 'src/dirty.txt'), { force: true });
    await git(wt, 'reset', '-q', '--hard', ctx.approvedSha);
    ctx.github.setChecks(ctx.approvedSha, failedGate(ctx.approvedSha));
    ctx.github.moveHead(ctx.approvedSha);
  });

  async function expectRefused(): Promise<void> {
    const wt = worktreeOf(ctx.fx);
    const headBefore = await git(wt, 'rev-parse', 'HEAD');
    const launch = sessions(ctx.fx);
    const from = ctx.github.log.length;
    const run = await drive(ctx.fx, RECOVER, {
      launcher: launch.launcher,
      transport: ctx.github.transport,
    });
    expect(run.exitCode).not.toBe(0);
    expect(`${run.stderr} ${run.error ?? ''}`.trim().length).toBeGreaterThan(0);
    expect(launch.calls).toHaveLength(0);
    const calls = ctx.github.log.slice(from);
    for (const name of WRITES) expect(calls).not.toContain(name);
    expect(ctx.github.merges).toHaveLength(0);
    expect((await ledgerBytes(wt)).equals(ctx.prefix)).toBe(true);
    expect((await ledgerBytes(ctx.fx.dir)).equals(mainLedger)).toBe(true);
    expect(await git(wt, 'rev-parse', 'HEAD')).toBe(headBefore);
  }

  for (const name of [
    'missing',
    'pending',
    'ambiguous',
    'untrusted',
    'cancelled',
    'failed commits',
    'successful',
  ]) {
    it(`AC2: a ${name} gate evidence set is refused without appending, a session, a push or a merge`, async () => {
      const set = unsafeChecks(ctx.approvedSha)[name];
      expect(set).toBeDefined();
      ctx.github.setChecks(ctx.approvedSha, set ?? []);
      await expectRefused();
    }, 10_000);
  }

  it('AC2: a failed gate on the wrong pull request (the approved PR replaced by another) is refused', async () => {
    const replaced = ctx.github.replacePull();
    expect(replaced.number).not.toBe(42);
    try {
      await expectRefused();
    } finally {
      // Restore PR #42 as the open pull request.
      replaced.state = 'closed';
      const original = ctx.github.pulls.find((p) => p.number === 42);
      if (original) original.state = 'open';
    }
  }, 10_000);

  it('AC2: a failed gate whose PR head is another SHA than the approved one is refused', async () => {
    const other = await git(ctx.fx.dir, 'rev-parse', 'HEAD');
    expect(other).not.toBe(ctx.approvedSha);
    ctx.github.moveHead(other);
    ctx.github.setChecks(other, failedGate(other));
    await expectRefused();
  }, 10_000);

  it('AC2: a changed spec on the spec checkout is refused', async () => {
    const wt = worktreeOf(ctx.fx);
    const text = await readFile(join(wt, DRAFT), 'utf8');
    await commitFiles(wt, { [DRAFT]: `${text}\nChanged scope.\n` }, 'docs: change the spec scope');
    await expectRefused();
  }, 10_000);

  it('AC2: a dirty spec checkout is refused', async () => {
    await writeFile(join(worktreeOf(ctx.fx), 'src/dirty.txt'), 'uncommitted\n');
    await expectRefused();
  }, 10_000);

  it('AC2: a changed local tip (a commit after the approved SHA) is refused', async () => {
    const wt = worktreeOf(ctx.fx);
    await commitFiles(wt, { 'src/tip.txt': 'new tip\n' }, 'feat: move the tip');
    expect(await git(wt, 'rev-parse', 'HEAD')).not.toBe(ctx.approvedSha);
    await expectRefused();
  }, 10_000);
});
