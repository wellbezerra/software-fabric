import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  cli,
  drive,
  fakeLaunchers,
  fixture,
  mainState,
  SPEC,
  worktreeOf,
} from './support.ts';

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe('SPEC-018 AC1: owner gate', () => {
  afterEach(cleanup);

  it('AC1: drive on a draft exits 0 reporting awaiting_owner_approval, starts no session and writes nothing', async () => {
    const fx = await fixture();
    const before = await mainState(fx);
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher });

    expect(result.error).toBeUndefined();
    expect(result.exitCode).toBe(0);
    expect(result.steps.map((s) => s.step)).toEqual(['awaiting_owner_approval']);
    expect(result.steps[0]?.exit_code).toBe(0);
    expect(calls).toHaveLength(0);
    expect(await mainState(fx)).toEqual(before);
    expect(await exists(worktreeOf(fx))).toBe(false);
    expect(await exists(join(fx.dir, '.factory/runs', SPEC))).toBe(false);
  }, 10_000);

  it('AC1: the CLI form of drive on a draft exits 0 with no worktree and no run record', async () => {
    const fx = await fixture();
    const before = await mainState(fx);
    const out = await cli(fx, ['drive', SPEC]);

    expect(out.code).toBe(0);
    expect(out.stdout).toContain('awaiting_owner_approval');
    expect(await exists(worktreeOf(fx))).toBe(false);
    expect(await exists(join(fx.dir, '.factory/runs', SPEC))).toBe(false);
    expect(await mainState(fx)).toEqual(before);
  }, 10_000);
});
