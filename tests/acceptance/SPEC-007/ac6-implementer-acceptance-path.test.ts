import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  expectLineNaming,
  expectRealOutput,
  implementerResult,
  type RunResult,
  removeDir,
  runFactory,
  writeJson,
} from './support.ts';

describe('AC6: an implementer cannot report acceptance tests', () => {
  let dir = '';
  let reported: RunResult = { status: null, stdout: '', output: '' };

  beforeAll(() => {
    dir = createDir('spec007-ac6-');
    const file = writeJson(
      dir,
      'acceptance-path.json',
      implementerResult('claude-sonnet-5-5', ['src/a.ts', 'tests/acceptance/SPEC-007/a.test.ts']),
    );
    reported = runFactory(['validate', file]);
  });

  afterAll(() => {
    removeDir(dir);
  });

  it('exits 1 and names the files field', () => {
    expect(reported.status).toBe(1);
    expectRealOutput(reported);
    expectLineNaming(reported.output, ['files']);
  }, 10000);

  it('positive control: the same result without the acceptance path exits 0', () => {
    const file = writeJson(
      dir,
      'source-only.json',
      implementerResult('claude-sonnet-5-5', ['src/a.ts', 'tests/unit/a.test.ts']),
    );
    const run = runFactory(['validate', file]);
    expect(run.status).toBe(0);
    expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
  }, 10000);
});
