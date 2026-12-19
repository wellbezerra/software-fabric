import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  cliAt,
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

  it('AC5: a test-bug block exits 1 naming the test failure and no further session starts', async () => {
    const fx = await approvedFixture();
    const wt = worktreeOf(fx);
    // The rejected validation is saved but its session fails, so drive does not submit it.
    const { calls, launcher } = fakeLaunchers(fx, {
      validator: { body: { verdict: 'REJECTED' }, timedOut: true },
    });
    const transport = recordingTransport();
    const first = await drive(fx, [SPEC], { launcher, transport });

    expect(first.exitCode).toBe(1);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(1);
    expect(calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
    expect((await lastEvent(wt)).to).not.toBe('blocked');

    // The test-bug class comes only from a manual submit of the rejected validator result.
    const classed = await cliAt(wt, fx.env, ['submit', SPEC, '--failure', 'test']);
    // The rejected validation blocks on submit; a stop or refusal exits 1 (docs/drive.md).
    expect(classed.code).toBe(1);
    const event = await lastEvent(wt);
    expect(event.to).toBe('blocked');
    expect(event.failure).toBe('test');

    // Drive stops on the block with exit 1, names it, and starts no session.
    const rerun = await drive(fx, [SPEC], { launcher, transport });
    expect(rerun.exitCode).toBe(1);
    expect(`${rerun.stderr} ${rerun.steps.at(-1)?.failure ?? ''}`).toMatch(/block/i);
    expect(`${rerun.stderr} ${rerun.steps.at(-1)?.failure ?? ''}`).toMatch(/test/i);
    // The implementer and the one validator ran before the block; the rerun starts nothing.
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
