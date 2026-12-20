// AC1: after every batch the factory appends, one schema-valid checkpoint matches the verified
// final tip and status, including a two-event recovery batch.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkpointRel,
  FIELDS,
  Fixture,
  line,
  projectLedger,
  repoRoot,
  SPEC,
  sha256,
} from './support.ts';

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => unknown;
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(
  JSON.parse(readFileSync(join(repoRoot, 'schemas/checkpoint.v1.json'), 'utf8')) as object,
);

interface Batch {
  label: string;
  ledger: string;
  checkpoint: string | null;
  status: Record<string, unknown>;
  appended: number;
}

const batches: Batch[] = [];
let fx: Fixture;

function record(label: string, before: number): void {
  const ledger = fx.read('docs/ledger/SPEC-901.jsonl');
  batches.push({
    label,
    ledger,
    checkpoint: fx.readOrNull(checkpointRel),
    status: JSON.parse(fx.must(['status', SPEC]).stdout) as Record<string, unknown>,
    appended: fx.ledgerLines().length - before,
  });
}

beforeAll(() => {
  fx = new Fixture('ac1');
  let n = 0;
  fx.createDraft();
  record('new (draft)', n);
  n = fx.ledgerLines().length;
  fx.approve();
  record('approve', n);
  n = fx.ledgerLines().length;
  fx.startBranch();
  fx.packet();
  record('next (implementing)', n);
  n = fx.ledgerLines().length;
  fx.implement();
  record('implementer submit (validating)', n);
  n = fx.ledgerLines().length;
  const rejected = fx.validate('REJECTED');
  if (rejected.status === null) throw new Error('validator submit did not run');
  record('validator submit (blocked)', n);
  n = fx.ledgerLines().length;
  const recovered = fx.validate('VALIDATED', ['--recover', 'test', '--escalate']);
  if (recovered.status !== 0) {
    throw new Error(`recovery submit exited ${recovered.status}\n${recovered.stderr}`);
  }
  record('recovery submit', n);
}, 60_000);

afterAll(() => fx?.cleanup());

describe('AC1: latest verified snapshot', () => {
  it('records the expected batches, with a two-event recovery batch last', () => {
    expect(batches.map((b) => b.status.state)).toEqual([
      'draft',
      'approved',
      'implementing',
      'validating',
      'blocked',
      expect.any(String),
    ]);
    expect(batches.slice(0, 5).map((b) => b.appended)).toEqual([1, 1, 1, 1, 1]);
    expect(batches[5]?.appended).toBe(2);
  });

  it('publishes a schema-valid checkpoint after every batch', () => {
    for (const b of batches) {
      expect(b.checkpoint, b.label).not.toBeNull();
      const parsed = JSON.parse(b.checkpoint ?? 'null') as Record<string, unknown>;
      expect(validate(parsed), `${b.label}: ${JSON.stringify(validate.errors)}`).toBe(true);
      expect(Object.keys(parsed), b.label).toEqual([...FIELDS]);
    }
  });

  it('matches an independent projection of the ledger bytes after every batch', () => {
    for (const b of batches) {
      const expected = projectLedger(b.ledger);
      expect(JSON.parse(b.checkpoint ?? 'null'), b.label).toEqual(expected);
      expect(b.checkpoint, b.label).toBe(line(expected));
    }
  });

  it('matches factory status (spec, issue, state, tip, round) after every batch', () => {
    for (const b of batches) {
      const cp = JSON.parse(b.checkpoint ?? 'null') as Record<string, unknown>;
      for (const k of ['spec', 'issue', 'state', 'tip', 'round']) {
        expect(cp[k], `${b.label} ${k}`).toEqual(b.status[k]);
      }
    }
  });

  it('publishes only the final event of the recovery batch', () => {
    const last = batches[5];
    const lines = (last?.ledger ?? '').split('\n').filter((l) => l.length > 0);
    const finalEvent = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    const middleEvent = JSON.parse(lines.at(-2) ?? '{}') as Record<string, unknown>;
    expect(middleEvent.from).toBe('blocked');
    const cp = JSON.parse(last?.checkpoint ?? 'null') as Record<string, unknown>;
    expect(cp.tip).toBe(sha256(lines.at(-1) ?? ''));
    expect(cp.tip).not.toBe(sha256(lines.at(-2) ?? ''));
    expect(cp.state).toBe(finalEvent.to);
    expect(cp.ts).toBe(finalEvent.ts);
  });

  it('agrees with context on the final batch', () => {
    const ctx = fx.context();
    expect(ctx.status).toBe(0);
    expect(ctx.stdout).toBe(batches[5]?.checkpoint);
  });
});
