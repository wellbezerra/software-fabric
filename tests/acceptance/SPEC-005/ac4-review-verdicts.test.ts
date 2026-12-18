import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  removeDir,
  reviewResult,
  runValidate,
  writeJson,
} from './support.ts';

const BLOCKER = {
  file: 'src/contracts/validate.ts',
  line: 12,
  severity: 'blocker',
  problem: 'unknown fields are accepted',
};

describe('AC4: review verdicts match their findings', () => {
  let dir = '';
  const results: Record<
    'approvedWithBlocker' | 'changesWithoutFindings' | 'prWithoutPr',
    CliResult
  > = {
    approvedWithBlocker: { status: null, output: '' },
    changesWithoutFindings: { status: null, output: '' },
    prWithoutPr: { status: null, output: '' },
  };

  beforeAll(() => {
    dir = createDir();
    results.approvedWithBlocker = runValidate([
      writeJson(dir, 'approved-with-blocker.json', reviewResult('reviewer', 'APPROVED', [BLOCKER])),
    ]);
    results.changesWithoutFindings = runValidate([
      writeJson(
        dir,
        'changes-without-findings.json',
        reviewResult('reviewer', 'CHANGES_REQUESTED', []),
      ),
    ]);
    results.prWithoutPr = runValidate([
      writeJson(dir, 'pr-without-pr.json', reviewResult('pr-reviewer', 'APPROVED', [])),
    ]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 1 with problem lines for APPROVED carrying a blocker finding', () => {
    expect(results.approvedWithBlocker.status).toBe(1);
    expectRealProblems(results.approvedWithBlocker);
  });

  it('exits 1 with problem lines for CHANGES_REQUESTED with no findings', () => {
    expect(results.changesWithoutFindings.status).toBe(1);
    expectRealProblems(results.changesWithoutFindings);
  });

  it('exits 1 with problem lines for a pr-reviewer result without pr', () => {
    expect(results.prWithoutPr.status).toBe(1);
    expectRealProblems(results.prWithoutPr);
  });
});
