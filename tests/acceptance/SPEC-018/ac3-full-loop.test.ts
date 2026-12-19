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

describe('SPEC-018 AC3: full loop', () => {
  afterEach(cleanup);

  it('AC3: one invocation takes the approved spec to merged through implementer, validator, publish, pr-reviewer and merge', async () => {
    const fx = await approvedFixture();
    const order: string[] = [];
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport(order) });

    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls.map((c) => c.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);
    expect(result.steps.map((s) => s.step)).toEqual([
      'implementer',
      'validator',
      'publish',
      'pr-reviewer',
      'merge',
    ]);
    expect(result.stdout.split('\n').filter((l) => l.trim() !== '')).toHaveLength(5);
    for (const step of result.steps) {
      expect(step.spec).toBe(SPEC);
      expect(step.exit_code).toBe(0);
    }
    expect(result.steps.at(-1)?.state_after).toBe('merged');

    const events = (await readFile(join(worktreeOf(fx), LEDGER), 'utf8')).trim().split('\n');
    expect(JSON.parse(events.at(-1) ?? '{}')).toMatchObject({ to: 'merged' });
  }, 10_000);
});
