import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  fakeLaunchers,
  LEDGER,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

/** The last ledger event of the spec checkout, where drive keeps its ledger. */
async function lastEvent(root: string): Promise<{ to?: string; failure?: string }> {
  const lines = (await readFile(join(root, LEDGER), 'utf8')).trim().split('\n');
  return JSON.parse(lines.at(-1) ?? '{}') as { to?: string; failure?: string };
}

describe('SPEC-018 AC5: stops', () => {
  afterEach(cleanup);

  it('AC5: a blocked implementation exits 1 naming the block and starts no further session', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, {
      implementer: { body: { status: 'BLOCKED', notes: 'fixture blocked' } },
    });
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });

    expect(result.exitCode).toBe(1);
    expect(`${result.stderr} ${result.steps.at(-1)?.failure ?? ''}`).toMatch(/block/i);
    expect(calls.map((c) => c.role)).toEqual(['implementer']);
    expect((await lastEvent(worktreeOf(fx))).to).toBe('blocked');
  }, 10_000);

  it('AC5: a test-bug block (REJECTED validation) exits 1 and no further session starts until recovery', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, {
      validator: { body: { verdict: 'REJECTED' } },
    });
    const transport = recordingTransport();
    const first = await drive(fx, [SPEC], { launcher, transport });

    expect(first.exitCode).toBe(1);
    expect(first.steps.at(-1)?.state_after).toBe('blocked');
    expect(`${first.stderr}`).toMatch(/block|REJECTED/i);
    // drive submits validator results without --failure, so the block has no class yet.
    const event = await lastEvent(worktreeOf(fx));
    expect(event.to).toBe('blocked');
    expect(event.failure).toBeUndefined();
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(1);
    expect(calls.some((c) => c.role === 'pr-reviewer')).toBe(false);

    // Without the recovery action, a rerun stops again and starts nothing.
    const rerun = await drive(fx, [SPEC], { launcher, transport });
    expect(rerun.exitCode).toBe(1);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(1);
    expect(calls).toHaveLength(2);
  }, 10_000);

  it('AC5: a budget block exits 1 naming budget and starts no further session', async () => {
    const fx = await approvedFixture({ budget: '1' });
    const { calls, launcher } = fakeLaunchers(fx, { implementer: { cost: 5 } });
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/budget/i);
    expect(calls.map((c) => c.role)).toEqual(['implementer']);
    const event = await lastEvent(worktreeOf(fx));
    expect(event.to).toBe('blocked');
    expect(event.failure).toBe('budget');
  }, 10_000);
});
