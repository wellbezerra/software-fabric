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
  SPEC,
} from './support.ts';

async function lastEvent(root: string): Promise<{ to?: string; failure?: string }> {
  const lines = (await readFile(join(root, LEDGER), 'utf8')).trim().split('\n');
  return JSON.parse(lines.at(-1) ?? '{}') as { to?: string; failure?: string };
}

describe('SPEC-018 AC5: stops', () => {
  afterEach(cleanup);

  it('AC5: a blocked implementation exits 1 naming the failure and starts no further session', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, {
      implementer: { body: { status: 'BLOCKED', notes: 'fixture blocked' } },
    });
    const result = await drive(fx, [SPEC], {
      launcher,
      transport: (await import('./support.ts')).fakeTransport(),
    });

    expect(exitOf(result)).toBe(1);
    expect(result.stderr).toMatch(/implementation/);
    expect(calls.map((c) => c.role)).toEqual(['implementer']);
    expect((await lastEvent(fx.dir)).to).toBe('blocked');
  }, 10_000);

  it('AC5: a test-bug block exits 1 naming the failure and starts no further session', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx, { validator: { body: { verdict: 'REJECTED' } } });
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(1);
    const event = await lastEvent(fx.dir);
    expect(event.to).toBe('blocked');
    expect(event.failure).toBeTruthy();
    expect(result.stderr).toContain(String(event.failure));
    expect(calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
    expect(calls.filter((c) => c.role === 'validator')).toHaveLength(1);
  }, 10_000);

  it('AC5: a budget block exits 1 naming budget and starts no further session', async () => {
    const fx = await approvedFixture({ budget: '1' });
    const { calls, launcher } = fakeLaunchers(fx, { implementer: { cost: 5 } });
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(1);
    expect(result.stderr).toMatch(/budget/i);
    expect(calls.map((c) => c.role)).toEqual(['implementer']);
    const event = await lastEvent(fx.dir);
    expect(event.to).toBe('blocked');
    expect(event.failure).toBe('budget');
  }, 10_000);
});
