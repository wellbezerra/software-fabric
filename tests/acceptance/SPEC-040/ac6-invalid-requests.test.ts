import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, context, LEDGER, ledgerBytes, openFixture, SPEC, tree } from './support.ts';

const ARGUMENT_ERRORS: string[][] = [
  [],
  ['SPEC-1'],
  ['SPEC-0181'],
  ['spec-018'],
  ['018'],
  ['../SPEC-018'],
  [SPEC, '--fields', ''],
  [SPEC, '--fields'],
  [SPEC, '--fields', 'state,state'],
  [SPEC, '--fields', 'state,notes'],
  [SPEC, '--fields', 'armed'],
  [SPEC, '--fields', 'state,,tip'],
  [SPEC, 'extra'],
  [SPEC, '--fields', 'state', 'extra'],
  [SPEC, '--fields', 'state', '--fields', 'tip'],
  [SPEC, '--unknown'],
  [SPEC, 'SPEC-019'],
];

describe('SPEC-040 AC6: invalid requests', () => {
  afterEach(cleanup);

  it('AC6: argument errors exit 2 and history errors exit 1, with empty stdout and a diagnostic on stderr', async () => {
    const fx = await openFixture();
    const before = await tree(fx.dir);

    for (const args of ARGUMENT_ERRORS) {
      const out = await context(fx, args);
      const label = `context ${JSON.stringify(args)}`;
      expect(out.code, label).toBe(2);
      expect(out.stdout, label).toBe('');
      expect(out.stderr.trim(), label).not.toBe('');
    }

    // Absent ledger for a valid ID, with valid and default selectors.
    for (const args of [['SPEC-999'], ['SPEC-999', '--fields', 'state']]) {
      const out = await context(fx, args);
      const label = `context ${JSON.stringify(args)}`;
      expect(out.code, label).toBe(1);
      expect(out.stdout, label).toBe('');
      expect(out.stderr.trim(), label).not.toBe('');
    }
    expect(await tree(fx.dir), 'nothing written').toBe(before);

    // Corrupt history: a malformed final line.
    const bytes = (await ledgerBytes(fx.dir)).toString('utf8');
    await writeFile(join(fx.dir, LEDGER), `${bytes}not json\n`);
    const corrupt = await context(fx, [SPEC]);
    expect(corrupt.code).toBe(1);
    expect(corrupt.stdout).toBe('');
    expect(corrupt.stderr.trim()).not.toBe('');
  }, 10_000);
});
