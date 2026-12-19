import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  exitOf,
  fakeLaunchers,
  fakeTransport,
  LEDGER,
  type LedgerEvent,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-018 AC7: resume', () => {
  afterEach(cleanup);

  it('AC7: a rerun submits the saved valid result without a new session, continues, and writes no duplicate events', async () => {
    const fx = await approvedFixture();
    // The first invocation writes a valid implementer result, then the session is reported as interrupted.
    const first = fakeLaunchers(fx, { implementer: { timedOut: true } });
    const firstRun = await drive(fx, [SPEC], {
      launcher: first.launcher,
      transport: fakeTransport(),
    });
    expect(exitOf(firstRun)).toBe(1);
    expect(first.calls.filter((c) => c.role === 'implementer')).toHaveLength(1);

    const second = fakeLaunchers(fx);
    const rerun = await drive(fx, [SPEC], {
      launcher: second.launcher,
      transport: fakeTransport(),
    });

    expect(exitOf(rerun)).toBe(0);
    expect(second.calls.some((c) => c.role === 'implementer')).toBe(false);
    expect(
      rerun.steps.find((s) => s.step === 'implementer' || s.role === 'implementer')?.resumed,
    ).toBe(true);
    expect(second.calls.map((c) => c.role)).toEqual(['validator', 'pr-reviewer']);

    const events = (await readFile(join(worktreeOf(fx), LEDGER), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LedgerEvent);
    const prevs = events.map((e) => e.prev).filter((p) => p !== undefined);
    expect(new Set(prevs).size).toBe(prevs.length);
    expect(events.at(-1)?.to).toBe('merged');
  }, 10_000);
});
