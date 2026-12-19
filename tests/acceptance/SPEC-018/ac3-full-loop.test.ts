import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  fakeLaunchers,
  fakeTransport,
  LEDGER,
  SPEC,
  type Step,
} from './support.ts';

describe('SPEC-018 AC3: full loop', () => {
  afterEach(cleanup);

  it('AC3: one invocation takes the approved spec to merged through implementer, validator, publish, pr-reviewer and merge', async () => {
    const fx = await approvedFixture();
    const order: string[] = [];
    const transport = fakeTransport(order);
    const { calls, launcher } = fakeLaunchers(fx);
    const tracked = async (spec: Parameters<typeof launcher>[0]) => {
      order.push(`session:${spec.command}`);
      return launcher(spec);
    };
    const result = await drive(fx, [SPEC], { launcher: tracked, transport });

    expect(result.refused).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(calls.map((c) => c.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);

    const steps: Step[] = result.steps;
    expect(steps.length).toBeGreaterThanOrEqual(5);
    for (const step of steps) {
      expect(step.spec).toBe(SPEC);
      expect(typeof step.step).toBe('string');
      expect(typeof step.exit_code).toBe('number');
    }
    const names = steps.map((s) => s.step);
    const ordered = ['implementer', 'validator', 'publish', 'pr-reviewer', 'merge'];
    let cursor = 0;
    for (const name of names) {
      if (name === ordered[cursor]) cursor += 1;
    }
    expect(cursor).toBe(ordered.length);
    expect(steps.at(-1)?.state_after).toBe('merged');
    expect(steps.every((s) => s.exit_code === 0)).toBe(true);

    const ledger = (await readFile(join(fx.dir, LEDGER), 'utf8')).trim().split('\n');
    const last = JSON.parse(ledger.at(-1) ?? '{}') as { to?: string };
    expect(last.to).toBe('merged');
    expect(order.filter((e) => e === 'publish' || e === 'merge')).toEqual(['publish', 'merge']);
    expect(order.indexOf('publish')).toBeGreaterThan(order.indexOf('session:claude'));
    expect(order.indexOf('merge')).toBeGreaterThan(order.lastIndexOf('session:claude'));
  }, 10_000);
});
