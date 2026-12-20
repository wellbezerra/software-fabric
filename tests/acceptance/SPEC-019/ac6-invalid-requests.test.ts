import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, factory, LEDGER, makeFixture, newSpec, SPEC } from './support.ts';

describe('AC6: invalid requests', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = makeFixture(true);
    expect(newSpec(fx).status).toBe(0);
  });

  afterEach(() => {
    fx.cleanup();
  });

  const argumentErrors: Array<{ name: string; args: string[] }> = [
    { name: 'an invalid spec ID', args: ['context', 'SPEC-1'] },
    { name: 'an empty selector', args: ['context', SPEC, '--fields', ''] },
    { name: 'a duplicate field', args: ['context', SPEC, '--fields', 'state,state'] },
    { name: 'an unknown field', args: ['context', SPEC, '--fields', 'state,notes'] },
    { name: 'an extra argument', args: ['context', SPEC, 'extra'] },
  ];

  for (const sample of argumentErrors) {
    it(`exits 2 with empty stdout and a stderr diagnostic for ${sample.name}`, () => {
      const run = factory(fx, sample.args);
      expect(run.status).toBe(2);
      expect(run.stdout).toBe('');
      expect(run.stderr.trim().length).toBeGreaterThan(0);
    });
  }

  it('exits 1 with empty stdout and a stderr diagnostic when the ledger is absent', () => {
    rmSync(join(fx.root, LEDGER));
    const run = factory(fx, ['context', SPEC]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr.trim().length).toBeGreaterThan(0);
  });
});
