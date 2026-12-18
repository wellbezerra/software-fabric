import { basename } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  implementerResult,
  outputLines,
  removeDir,
  runValidate,
  without,
  writeJson,
} from './support.ts';

describe('AC2: unknown, missing and out-of-enum fields are named', () => {
  let dir = '';
  let extraFile = '';
  let missingFile = '';
  let doneFile = '';
  let result: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    const base = implementerResult();
    extraFile = writeJson(dir, 'extra.json', { ...base, extra: 'not in the schema' });
    missingFile = writeJson(dir, 'missing.json', without(base, 'model'));
    doneFile = writeJson(dir, 'done.json', { ...base, status: 'DONE' });
    result = runValidate([extraFile, missingFile, doneFile]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  function linesFor(file: string): string[] {
    return outputLines(result.output).filter((line) => line.includes(basename(file)));
  }

  it('exits 1 with problem lines', () => {
    expect(result.status).toBe(1);
    expectRealProblems(result);
  });

  it('has at least one problem line naming each of the three files', () => {
    for (const file of [extraFile, missingFile, doneFile]) {
      expect(linesFor(file).length).toBeGreaterThan(0);
    }
  });

  it('names the unknown field extra for the extra-field file', () => {
    expect(linesFor(extraFile).join('\n')).toMatch(/extra/);
  });

  it('names the missing field model for the file without it', () => {
    expect(linesFor(missingFile).join('\n')).toMatch(/model/);
  });

  it('names the out-of-enum field status for the DONE file', () => {
    expect(linesFor(doneFile).join('\n')).toMatch(/status/);
  });
});
