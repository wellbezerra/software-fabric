import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approve,
  CANONICAL_FIELDS,
  DRAFT,
  type Fixture,
  factory,
  makeFixture,
  newSpec,
  SPEC,
  snapshot,
  statusOf,
} from './support.ts';

const SENTINEL = 'SENTINEL-NOTE-7f3a-do-not-emit';

describe('AC2: selective context', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = makeFixture(true);
  });

  afterEach(() => {
    fx.cleanup();
  });

  it('emits exactly the requested fields, armed or disarmed, with no sentinel and no file change', () => {
    // Sentinel text sits in the spec body before approval, so it is free text the ledger never projects.
    const created = newSpec(fx);
    expect(created.status, created.stderr).toBe(0);
    writeFileSync(join(fx.root, DRAFT), `${readSpec(fx)}\n${SENTINEL}\n`);
    const approved = approve(fx);
    expect(approved.status, approved.stderr).toBe(0);
    const status = statusOf(fx);

    const cases: Array<{ args: string[]; fields: string[] }> = [
      { args: ['context', SPEC], fields: CANONICAL_FIELDS },
      { args: ['context', SPEC, '--fields', 'state,tip'], fields: ['state', 'tip'] },
      { args: ['context', SPEC, '--fields', 'ts'], fields: ['ts'] },
    ];

    for (const armed of [true, false]) {
      if (!armed) {
        writeFileSync(join(fx.root, 'factory.yaml'), 'armed: false\n');
      }
      for (const testCase of cases) {
        const before = snapshot(fx.root);
        const run = factory(fx, testCase.args);
        const after = snapshot(fx.root);

        expect(run.status, run.stderr).toBe(0);
        expect(run.stderr).toBe('');
        expect(run.stdout.endsWith('\n')).toBe(true);
        expect(run.stdout).not.toContain(SENTINEL);
        expect(after).toEqual(before);

        const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
        expect(Object.keys(parsed)).toEqual(testCase.fields);
        for (const field of testCase.fields) {
          if (field in status) expect(parsed[field]).toEqual(status[field as keyof typeof status]);
        }
      }
    }
  });
});

function readSpec(fx: Fixture): string {
  return readFileSync(join(fx.root, DRAFT), 'utf8');
}
