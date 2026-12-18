import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  removeDir,
  runValidate,
  writeJson,
  writeText,
} from './support.ts';

describe('AC8: usage errors and broken input', () => {
  let dir = '';
  let noArgs: CliResult = { status: null, output: '' };
  let missing: CliResult = { status: null, output: '' };
  let malformed: CliResult = { status: null, output: '' };
  let unknownSchema: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    noArgs = runValidate([]);
    missing = runValidate([join(dir, 'does-not-exist.json')]);
    const malformedFile = writeText(dir, 'malformed.json', '{ "schema": "packet.v1", ');
    malformed = runValidate([malformedFile]);
    const unknownFile = writeJson(dir, 'unknown.json', { schema: 'unknown.v1', spec: 'SPEC-005' });
    unknownSchema = runValidate([unknownFile]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 2 when run with no arguments', () => {
    expect(noArgs.status).toBe(2);
  });

  it('exits 2 for a file that does not exist', () => {
    expect(missing.status).toBe(2);
  });

  it('exits 1 with problem lines for malformed JSON', () => {
    expect(malformed.status).toBe(1);
    expectRealProblems(malformed);
  });

  it('exits 1 with problem lines for an unknown schema name', () => {
    expect(unknownSchema.status).toBe(1);
    expectRealProblems(unknownSchema);
  });
});
