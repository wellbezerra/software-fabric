// AC6: argument errors exit 2 and history errors exit 1, both with empty stdout and a diagnostic.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, cli, fixture, LEDGER, SPEC, tree } from './support.ts';

afterEach(cleanup);

const argumentErrors: string[][] = [
  ['context'],
  ['context', 'SPEC-90'],
  ['context', 'SPEC-0900'],
  ['context', 'spec-090'],
  ['context', 'SPEC-ABC'],
  ['context', '../SPEC-090'],
  ['context', SPEC, '--fields', ''],
  ['context', SPEC, '--fields'],
  ['context', SPEC, '--fields', ','],
  ['context', SPEC, '--fields', 'state,'],
  ['context', SPEC, '--fields', 'state,state'],
  ['context', SPEC, '--fields', 'tip,state,tip'],
  ['context', SPEC, '--fields', 'notes'],
  ['context', SPEC, '--fields', 'state,armed'],
  ['context', SPEC, '--fields', 'State'],
  ['context', SPEC, 'extra'],
  ['context', SPEC, SPEC],
  ['context', SPEC, '--fields', 'state', 'extra'],
  ['context', SPEC, '--verbose'],
];

describe('AC6 invalid requests', () => {
  it('exits 2 on argument errors with empty stdout and a diagnostic', async () => {
    const fx = await fixture();
    const before = await tree(fx.dir);
    for (const args of argumentErrors) {
      const run = await cli(fx, args);
      expect(run.code, args.join(' ')).toBe(2);
      expect(run.stdout, args.join(' ')).toBe('');
      expect(run.stderr.trim(), args.join(' ')).not.toBe('');
    }
    expect(await tree(fx.dir)).toEqual(before);
  });

  it('exits 1 on an absent or corrupt ledger with empty stdout and a diagnostic', async () => {
    const fx = await fixture();
    const absent = await cli(fx, ['context', 'SPEC-091']);
    expect(absent.code).toBe(1);
    expect(absent.stdout).toBe('');
    expect(absent.stderr.trim()).not.toBe('');
    const withFields = await cli(fx, ['context', 'SPEC-091', '--fields', 'state']);
    expect(withFields).toMatchObject({ code: 1, stdout: '' });

    const path = join(fx.dir, LEDGER);
    const good = await readFile(path, 'utf8');
    for (const text of ['', '{not json\n', good.replace('"draft"', '"drafted"')]) {
      await writeFile(path, text);
      const run = await cli(fx, ['context', SPEC]);
      expect(run.code, JSON.stringify(text)).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.stderr.trim()).not.toBe('');
    }
  });

  it('lists context in the CLI usage', async () => {
    const fx = await fixture();
    const run = await cli(fx, []);
    expect(run.code).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/\bcontext\b/);
  });
});
