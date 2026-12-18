import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  ledgerEvent,
  outputLines,
  PREV_HASH,
  removeDir,
  runValidate,
  writeText,
} from './support.ts';

describe('AC6: ledger lines are checked one by one', () => {
  let dir = '';
  let file = '';
  let result: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    const lines = [
      ledgerEvent(null, 'draft', null),
      // Line 2: `shipped` is not a state.
      ledgerEvent('draft', 'shipped', PREV_HASH),
      // Line 3: prev is 10 characters, not 64 lowercase hex.
      ledgerEvent('approved', 'implementing', 'abcdef0123'),
    ];
    file = writeText(
      dir,
      'SPEC-005.jsonl',
      `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
    );
    result = runValidate([file]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 1 with problem lines', () => {
    expect(result.status).toBe(1);
    expectRealProblems(result);
  });

  it('prefixes a problem line with the file and line 2', () => {
    expect(outputLines(result.output).some((line) => line.startsWith(`${file}:2`))).toBe(true);
  });

  it('prefixes a problem line with the file and line 3', () => {
    expect(outputLines(result.output).some((line) => line.startsWith(`${file}:3`))).toBe(true);
  });

  it('has no problem line for line 1', () => {
    expect(outputLines(result.output).some((line) => line.startsWith(`${file}:1`))).toBe(false);
  });
});
