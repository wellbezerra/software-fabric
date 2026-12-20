// AC6: argument errors exit 2 and history errors exit 1, each with empty stdout, a diagnostic on
// stderr and no change on disk.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEDGER, Repo, SPEC, tree } from './support.ts';

let fx: Repo;

beforeAll(() => {
  fx = Repo.create('ac6');
  fx.draft();
}, 20_000);

afterAll(() => fx?.cleanup());

function expectError(args: string[], code: number, repo: Repo = fx): void {
  const before = tree(repo.dir);
  const r = repo.factory(args);
  expect(r.status, `${args.join(' ')}: ${r.stderr}`).toBe(code);
  expect(r.stdout).toBe('');
  expect(r.stderr.trim().length).toBeGreaterThan(0);
  expect(tree(repo.dir)).toEqual(before);
}

const argumentErrors: [string, string[]][] = [
  ['a missing ID', ['context']],
  ['a lowercase ID', ['context', 'spec-937']],
  ['a two-digit ID', ['context', 'SPEC-93']],
  ['a four-digit ID', ['context', 'SPEC-9370']],
  ['a path traversal ID', ['context', '../SPEC-937']],
  ['a selector flag with no value', ['context', SPEC, '--fields']],
  ['an empty selector', ['context', SPEC, '--fields', '']],
  ['a selector with an empty name', ['context', SPEC, '--fields', 'tip,']],
  ['a duplicate field', ['context', SPEC, '--fields', 'round,round']],
  ['a duplicate among distinct fields', ['context', SPEC, '--fields', 'spec,ts,spec']],
  ['an unknown field', ['context', SPEC, '--fields', 'notes']],
  ['an unknown field beside known ones', ['context', SPEC, '--fields', 'state,armed']],
  ['a field in the wrong case', ['context', SPEC, '--fields', 'TIP']],
  ['an extra positional argument', ['context', SPEC, 'more']],
  ['a second spec ID', ['context', SPEC, 'SPEC-938']],
  ['an unknown flag', ['context', SPEC, '--all']],
  ['an argument after the selector', ['context', SPEC, '--fields', 'state', 'extra']],
];

describe('AC6: invalid requests', () => {
  for (const [label, args] of argumentErrors) {
    it(`exits 2 for ${label}`, () => expectError(args, 2));
  }

  it('exits 1 for a well-formed ID with no ledger', () => {
    expectError(['context', 'SPEC-938'], 1);
    expectError(['context', 'SPEC-938', '--fields', 'tip'], 1);
  });

  it('exits 1 for a ledger that fails verification', () => {
    const bad = fx.copy('ac6-bad');
    try {
      bad.write(LEDGER, `${bad.read(LEDGER)}{"prev":"${'0'.repeat(64)}"}\n`);
      expectError(['context', SPEC], 1, bad);
      expectError(['context', SPEC, '--fields', 'state'], 1, bad);
    } finally {
      bad.cleanup();
    }
  });

  it('exits 1 for an empty ledger file', () => {
    const bad = fx.copy('ac6-empty');
    try {
      bad.write(LEDGER, '');
      expectError(['context', SPEC], 1, bad);
    } finally {
      bad.cleanup();
    }
  });

  it('lists context in the CLI usage', () => {
    const r = fx.factory([]);
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/context SPEC-NNN/);
  });
});
