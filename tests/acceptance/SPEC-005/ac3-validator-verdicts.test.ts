import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  removeDir,
  runValidate,
  validatorResult,
  writeJson,
} from './support.ts';

const EVIDENCE = { command: 'npx vitest run', exit_code: 1, output: 'AssertionError: expected 1' };

describe('AC3: a validator approval cannot hide a failure', () => {
  let dir = '';
  const results: Record<'a' | 'b' | 'c' | 'd', CliResult> = {
    a: { status: null, output: '' },
    b: { status: null, output: '' },
    c: { status: null, output: '' },
    d: { status: null, output: '' },
  };

  beforeAll(() => {
    dir = createDir();
    const files = {
      // (a) VALIDATED while one criterion fails, with complete evidence.
      a: writeJson(
        dir,
        'a-validated-with-fail.json',
        validatorResult('VALIDATED', [
          { id: 'AC1', status: 'pass', duration_ms: 120 },
          { id: 'AC2', status: 'fail', duration_ms: 340, evidence: EVIDENCE },
        ]),
      ),
      // (b) REJECTED with a fail that has no evidence.
      b: writeJson(
        dir,
        'b-fail-without-evidence.json',
        validatorResult('REJECTED', [{ id: 'AC1', status: 'fail', duration_ms: 120 }]),
      ),
      // (c) a deferred criterion without a reason.
      c: writeJson(
        dir,
        'c-deferred-without-reason.json',
        validatorResult('VALIDATED', [
          { id: 'AC1', status: 'pass', duration_ms: 120 },
          { id: 'AC2', status: 'deferred', duration_ms: 0 },
        ]),
      ),
      // (d) REJECTED although every criterion passes.
      d: writeJson(
        dir,
        'd-rejected-all-pass.json',
        validatorResult('REJECTED', [
          { id: 'AC1', status: 'pass', duration_ms: 120 },
          { id: 'AC2', status: 'pass', duration_ms: 90 },
        ]),
      ),
    };
    results.a = runValidate([files.a]);
    results.b = runValidate([files.b]);
    results.c = runValidate([files.c]);
    results.d = runValidate([files.d]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 1 with a problem line for VALIDATED with a fail', () => {
    expect(results.a.status).toBe(1);
    expectRealProblems(results.a);
  });

  it('exits 1 with a problem line for a fail without evidence', () => {
    expect(results.b.status).toBe(1);
    expectRealProblems(results.b);
  });

  it('exits 1 with a problem line for a deferred criterion without a reason', () => {
    expect(results.c.status).toBe(1);
    expectRealProblems(results.c);
  });

  it('exits 1 with a problem line for REJECTED with every criterion passing', () => {
    expect(results.d.status).toBe(1);
    expectRealProblems(results.d);
  });
});
