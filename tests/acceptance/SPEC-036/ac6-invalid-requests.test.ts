// AC6: argument errors exit 2 and history errors exit 1, each with empty stdout and a diagnostic.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Fixture, ledgerRel, SPEC, snapshotTree } from './support.ts';

let fx: Fixture;

beforeAll(() => {
  fx = new Fixture('ac6');
  fx.createDraft();
  fx.approve();
}, 20_000);

afterAll(() => fx?.cleanup());

const argumentErrors: { label: string; args: string[] }[] = [
  { label: 'no ID', args: ['context'] },
  { label: 'lowercase ID', args: ['context', 'spec-901'] },
  { label: 'short ID', args: ['context', 'SPEC-91'] },
  { label: 'long ID', args: ['context', 'SPEC-9010'] },
  { label: 'path-like ID', args: ['context', '../SPEC-901'] },
  { label: 'selector flag without a value', args: ['context', SPEC, '--fields'] },
  { label: 'empty selector', args: ['context', SPEC, '--fields', ''] },
  { label: 'selector with an empty name', args: ['context', SPEC, '--fields', 'state,'] },
  { label: 'selector with only commas', args: ['context', SPEC, '--fields', ','] },
  { label: 'duplicate field', args: ['context', SPEC, '--fields', 'state,state'] },
  { label: 'duplicate among others', args: ['context', SPEC, '--fields', 'tip,state,tip'] },
  { label: 'unknown field', args: ['context', SPEC, '--fields', 'armed'] },
  { label: 'excluded free-text field', args: ['context', SPEC, '--fields', 'state,notes'] },
  { label: 'wrong-case field', args: ['context', SPEC, '--fields', 'State'] },
  { label: 'extra positional argument', args: ['context', SPEC, 'extra'] },
  { label: 'second ID', args: ['context', SPEC, 'SPEC-902'] },
  { label: 'unknown flag', args: ['context', SPEC, '--verbose'] },
  { label: 'extra argument after a selector', args: ['context', SPEC, '--fields', 'state', 'tip'] },
];

describe('AC6: invalid requests', () => {
  for (const c of argumentErrors) {
    it(`exits 2 for ${c.label}`, () => {
      const before = snapshotTree(fx.dir);
      const r = fx.factory(c.args);
      expect(r.status).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.trim().length).toBeGreaterThan(0);
      expect(snapshotTree(fx.dir)).toEqual(before);
    });
  }

  it('exits 1 for a well-formed ID whose ledger is absent', () => {
    const before = snapshotTree(fx.dir);
    for (const args of [
      ['context', 'SPEC-902'],
      ['context', 'SPEC-902', '--fields', 'state'],
    ]) {
      const r = fx.factory(args);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr.trim().length).toBeGreaterThan(0);
    }
    expect(snapshotTree(fx.dir)).toEqual(before);
  });

  it('exits 1 for a corrupt ledger', () => {
    const bad = fx.clone('ac6-corrupt');
    try {
      bad.write(ledgerRel, `${bad.read(ledgerRel)}{"schema":"ledger-event.v1"\n`);
      const r = bad.context();
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr.trim().length).toBeGreaterThan(0);
    } finally {
      bad.cleanup();
    }
  });

  it('lists context in the CLI usage', () => {
    const r = fx.factory([]);
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('context SPEC-NNN');
  });
});
