import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  BRANCH,
  cleanup,
  drive,
  fakeLaunchers,
  git,
  LEDGER,
  mainState,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-018 AC2: spec checkout', () => {
  afterEach(cleanup);

  it('AC2: creates the worktree on spec/NNN-slug with the verified ledger copied and leaves the main checkout unchanged', async () => {
    const fx = await approvedFixture();
    const mainHead = await git(fx.dir, 'rev-parse', 'HEAD');
    const mainLedger = await readFile(join(fx.dir, LEDGER));
    const before = await mainState(fx);
    const { launcher } = fakeLaunchers(fx);
    // One step is enough to create the checkout; the rest of the loop is covered by AC3.
    const result = await drive(fx, [SPEC], { launcher, maxSteps: 1 });

    expect(result.error).toBeUndefined();
    const worktree = worktreeOf(fx);
    expect(await git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(mainHead);
    const copied = await readFile(join(worktree, LEDGER));
    expect(copied.subarray(0, mainLedger.length).equals(mainLedger)).toBe(true);
    expect(await mainState(fx)).toEqual(before);
  }, 10_000);

  it('AC2: refuses a main ledger that is not a prefix of the worktree ledger and leaves both unchanged', async () => {
    const fx = await approvedFixture();
    const first = fakeLaunchers(fx);
    await drive(fx, [SPEC], { launcher: first.launcher, maxSteps: 1 });
    expect(first.calls.length).toBeGreaterThan(0);

    // The main checkout ledger now differs from the worktree ledger it was copied into.
    await appendFile(join(fx.dir, LEDGER), '{"divergent":true}\n');
    const mainBefore = await mainState(fx);
    const worktreeLedger = await readFile(join(worktreeOf(fx), LEDGER));
    const second = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher: second.launcher });

    expect(result.error).toBeUndefined();
    expect(result.exitCode).toBe(1);
    expect(second.calls).toHaveLength(0);
    expect((await readFile(join(worktreeOf(fx), LEDGER))).equals(worktreeLedger)).toBe(true);
    expect(await mainState(fx)).toEqual(mainBefore);
  }, 10_000);
});
