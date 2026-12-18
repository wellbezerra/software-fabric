import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  implementerResult,
  type RunResult,
  removeDir,
  reviewerResult,
  runFactory,
  validatorResult,
  writeJson,
} from './support.ts';

const SAME_MODEL = 'claude-sonnet-5-5';
const OTHER_MODEL = 'claude-haiku-5-5';

describe('AC5: results from the same model are refused', () => {
  let dir = '';
  let implementer = '';
  let validator = '';
  let reviewer = '';
  let validatorRun: RunResult = { status: null, stdout: '', output: '' };
  let reviewerRun: RunResult = { status: null, stdout: '', output: '' };

  beforeAll(() => {
    dir = createDir('spec007-ac5-');
    implementer = writeJson(dir, 'implementer.json', implementerResult(SAME_MODEL, ['src/a.ts']));
    validator = writeJson(dir, 'validator.json', validatorResult(SAME_MODEL));
    reviewer = writeJson(dir, 'reviewer.json', reviewerResult('reviewer', OTHER_MODEL));
    validatorRun = runFactory(['independence', implementer, validator]);
    reviewerRun = runFactory(['independence', implementer, reviewer]);
  });

  afterAll(() => {
    removeDir(dir);
  });

  it('exits 1 when the validator result has the implementer model', () => {
    expect(validatorRun.status).toBe(1);
    expect(validatorRun.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
    expect(validatorRun.output.trim()).not.toBe('');
  });

  it('exits 0 when the reviewer result has a different model', () => {
    expect(reviewerRun.status).toBe(0);
    expect(reviewerRun.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
  });

  it('exits 0 for a pr-reviewer result with a different model', () => {
    const prReviewer = writeJson(
      dir,
      'pr-reviewer.json',
      reviewerResult('pr-reviewer', OTHER_MODEL),
    );
    const run = runFactory(['independence', implementer, prReviewer]);
    expect(run.status).toBe(0);
  }, 10000);
});
