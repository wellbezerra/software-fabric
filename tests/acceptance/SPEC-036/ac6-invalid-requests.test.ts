import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runContext, specId } from './support.ts';

const argumentErrors: [string, string[]][] = [
  ['invalid ID in lowercase', ['spec-036']],
  ['invalid ID with short number', ['SPEC-36']],
  ['invalid ID with long number', ['SPEC-0036']],
  ['empty selector', ['--fields', '']],
  ['duplicate field', ['--fields', 'tip,tip']],
  ['unknown field', ['--fields', 'bogus']],
  ['excluded free-text field', ['--fields', 'notes']],
  ['extra positional argument', [specId, 'extra']],
];

describe('AC6: invalid requests', () => {
  for (const [label, args] of argumentErrors) {
    it(`exits 2 with no stdout and a diagnostic for ${label}`, () => {
      const result = runContext(args);
      expect(result.status).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr.trim().length).toBeGreaterThan(0);
    });
  }

  it('exits 1 with no stdout and a diagnostic when the ledger is absent', () => {
    // SPEC-999 is a well-formed ID with no ledger anywhere in the repository.
    const result = runContext(['SPEC-999'], mkdtempSync(join(tmpdir(), 'spec036-absent-')));
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim().length).toBeGreaterThan(0);
  });
});
