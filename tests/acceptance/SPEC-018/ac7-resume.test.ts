import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  fakeLaunchers,
  LEDGER,
  type LedgerEvent,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

/** The ledger of the spec checkout, where the rerun writes its events. */
async function worktreeEvents(wt: string): Promise<LedgerEvent[]> {
  const text = (await readFile(join(wt, LEDGER), 'utf8')).trim();
  return text.split('\n').map((line) => JSON.parse(line) as LedgerEvent);
}

describe('SPEC-018 AC7: resume', () => {
  afterEach(cleanup);

  it('AC7: a rerun submits the saved valid implementer result without a new session and writes no duplicate events', async () => {
    const fx = await approvedFixture();
    // The implementer writes its valid result, then the session times out: drive stops with exit 1.
    const first = fakeLaunchers(fx, { implementer: { timedOut: true } });
    const firstRun = await drive(fx, [SPEC], {
      launcher: first.launcher,
      transport: recordingTransport(),
    });
    expect(firstRun.exitCode).toBe(1);
    expect(first.calls.filter((c) => c.role === 'implementer')).toHaveLength(1);

    const second = fakeLaunchers(fx);
    const rerun = await drive(fx, [SPEC], { launcher: second.launcher, maxSteps: 1 });

    expect(rerun.error).toBeUndefined();
    expect(rerun.steps).toHaveLength(1);
    expect(rerun.steps[0]).toMatchObject({ step: 'implementer', resumed: true });
    expect(second.calls.some((c) => c.role === 'implementer')).toBe(false);

    const events = await worktreeEvents(worktreeOf(fx));
    const prevs = events.map((e) => e.prev).filter((p): p is string => typeof p === 'string');
    expect(new Set(prevs).size).toBe(prevs.length);
  }, 10_000);

  it('AC7: the rerun continues to merged without repeating the implementer', async () => {
    const fx = await approvedFixture();
    const first = fakeLaunchers(fx, { implementer: { timedOut: true } });
    await drive(fx, [SPEC], { launcher: first.launcher, transport: recordingTransport() });

    const second = fakeLaunchers(fx);
    const rerun = await drive(fx, [SPEC], {
      launcher: second.launcher,
      transport: recordingTransport(),
    });

    expect(rerun.exitCode, rerun.stderr).toBe(0);
    expect(second.calls.map((c) => c.role)).toEqual(['validator', 'pr-reviewer']);
    const events = await worktreeEvents(worktreeOf(fx));
    expect(events.at(-1)?.to).toBe('merged');
  }, 10_000);
});
