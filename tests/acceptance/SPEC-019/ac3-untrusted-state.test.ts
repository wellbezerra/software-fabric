import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CANONICAL_FIELDS,
  CHECKPOINT,
  type Fixture,
  factory,
  LEDGER,
  makeFixture,
  newSpec,
  SPEC,
  snapshot,
  statusOf,
} from './support.ts';

describe('AC3: missing or untrusted state', () => {
  let fx: Fixture;
  let expected: Record<string, unknown>;

  beforeEach(() => {
    fx = makeFixture(true);
    const created = newSpec(fx);
    expect(created.status, created.stderr).toBe(0);
    const status = statusOf(fx);
    const lines = readFileSync(join(fx.root, LEDGER), 'utf8').trimEnd().split('\n');
    const lastEvent = JSON.parse(lines.at(-1) ?? '{}') as { ts: string };
    expected = {
      schema: 'checkpoint.v1',
      spec: SPEC,
      issue: 25,
      state: status.state,
      tip: status.tip,
      round: status.round,
      ts: lastEvent.ts,
    };
  });

  afterEach(() => {
    fx.cleanup();
  });

  const fixtures: Array<{ name: string; prepare: () => void }> = [
    {
      name: 'missing',
      prepare: () => {
        rmSync(join(fx.root, CHECKPOINT), { force: true });
      },
    },
    {
      name: 'malformed',
      prepare: () => {
        writeFileSync(join(fx.root, CHECKPOINT), '{"schema":"checkpoint.v1",');
      },
    },
    {
      name: 'stale',
      prepare: () => {
        writeFileSync(
          join(fx.root, CHECKPOINT),
          `${JSON.stringify({ ...expected, state: 'draft', tip: '0'.repeat(64), ts: '2020-01-01T00:00:00.000Z' })}\n`,
        );
      },
    },
    {
      name: 'forged',
      prepare: () => {
        writeFileSync(
          join(fx.root, CHECKPOINT),
          `${JSON.stringify({ ...expected, state: 'merged', round: 9 })}\n`,
        );
      },
    },
  ];

  for (const sample of fixtures) {
    it(`derives the canonical projection from valid history when the checkpoint is ${sample.name}`, () => {
      sample.prepare();
      const before = snapshot(fx.root);

      const run = factory(fx, ['context', SPEC]);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toBe('');
      const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
      expect(Object.keys(parsed)).toEqual(CANONICAL_FIELDS);
      expect(parsed).toEqual(expected);
      // Read-only: the untrusted file is left exactly as it was, and nothing is created.
      expect(snapshot(fx.root)).toEqual(before);
    });
  }

  it('fails on corrupt history with empty stdout and a diagnostic, and emits no context', () => {
    const ledgerPath = join(fx.root, LEDGER);
    const ledger = readFileSync(ledgerPath, 'utf8');
    writeFileSync(ledgerPath, ledger.replace('"draft"', '"drafx"'));
    const before = snapshot(fx.root);

    const run = factory(fx, ['context', SPEC]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr.trim().length).toBeGreaterThan(0);
    expect(snapshot(fx.root)).toEqual(before);
  });
});
