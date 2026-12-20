// AC1: after every batch the factory appends, exactly one schema-valid checkpoint matches the
// verified final tip and factory status, including a two-event recovery batch.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHECKPOINT,
  canonical,
  FIELDS,
  LEDGER,
  project,
  Repo,
  repoRoot,
  SPEC,
  sha256,
} from './support.ts';

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => unknown;
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const schema = JSON.parse(
  readFileSync(join(repoRoot, 'schemas/checkpoint.v1.json'), 'utf8'),
) as object;
const valid = ajv.compile(schema);

interface Snap {
  label: string;
  ledger: string;
  checkpoint: string | null;
  files: string[];
  status: Record<string, unknown>;
  added: number;
}

const snaps: Snap[] = [];
let fx: Repo;

function snap(label: string, before: number): number {
  const lines = fx.lines();
  snaps.push({
    label,
    ledger: fx.read(LEDGER),
    checkpoint: fx.readOrNull(CHECKPOINT),
    files: readdirSync(fx.path('docs/checkpoints')),
    status: fx.status(),
    added: lines.length - before,
  });
  return lines.length;
}

beforeAll(() => {
  fx = Repo.create('ac1');
  fx.draft();
  let n = snap('new', 0);
  const approved = fx.tryApprove();
  if (approved.status !== 0) throw new Error(`approve failed: ${approved.stderr}`);
  n = snap('approve', n);
  fx.branch();
  fx.next();
  n = snap('next', n);
  fx.prepareImplementer('implemented');
  fx.ok(['submit', SPEC]);
  n = snap('implementer submit', n);
  const rejected = fx.validate('REJECTED');
  if (rejected.status === null) throw new Error('validator submit did not run');
  n = snap('validator rejects', n);
  const recovered = fx.validate('VALIDATED', ['--recover', 'test', '--escalate']);
  if (recovered.status !== 0) throw new Error(`recovery failed: ${recovered.stderr}`);
  snap('recovery', n);
}, 60_000);

afterAll(() => fx?.cleanup());

describe('AC1: latest verified snapshot', () => {
  it('covers single-event batches and a final two-event recovery batch', () => {
    expect(snaps.map((s) => s.status.state).slice(0, 5)).toEqual([
      'draft',
      'approved',
      'implementing',
      'validating',
      'blocked',
    ]);
    expect(snaps.slice(0, 5).map((s) => s.added)).toEqual([1, 1, 1, 1, 1]);
    expect(snaps[5]?.added).toBe(2);
  });

  it('keeps exactly one checkpoint file for the spec after every batch', () => {
    for (const s of snaps) expect(s.files, s.label).toEqual([`${SPEC}.json`]);
  });

  it('publishes a schema-valid checkpoint with canonical field order after every batch', () => {
    for (const s of snaps) {
      expect(s.checkpoint, s.label).not.toBeNull();
      const cp = JSON.parse(s.checkpoint ?? 'null') as Record<string, unknown>;
      expect(valid(cp), `${s.label}: ${JSON.stringify(valid.errors)}`).toBe(true);
      expect(Object.keys(cp), s.label).toEqual([...FIELDS]);
    }
  });

  it('equals the independent projection of the ledger bytes after every batch', () => {
    for (const s of snaps) {
      expect(s.checkpoint, s.label).toBe(canonical(project(s.ledger)));
    }
  });

  it('agrees with factory status on spec, issue, state, tip and round after every batch', () => {
    for (const s of snaps) {
      const cp = JSON.parse(s.checkpoint ?? 'null') as Record<string, unknown>;
      for (const k of ['spec', 'issue', 'state', 'tip', 'round']) {
        expect(cp[k], `${s.label} ${k}`).toEqual(s.status[k]);
      }
    }
  });

  it('publishes only the final event of the recovery batch', () => {
    const last = snaps[5];
    const lines = (last?.ledger ?? '').split('\n').filter((l) => l.length > 0);
    const final = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    const cp = JSON.parse(last?.checkpoint ?? 'null') as Record<string, unknown>;
    expect(cp.tip).toBe(sha256(lines.at(-1) ?? ''));
    expect(cp.tip).not.toBe(sha256(lines.at(-2) ?? ''));
    expect(cp.state).toBe(final.to);
    expect(cp.ts).toBe(final.ts);
    expect(cp.state).not.toBe('blocked');
  });

  it('context returns the same bytes as the final checkpoint', () => {
    const r = fx.context();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe(snaps[5]?.checkpoint);
  });
});
