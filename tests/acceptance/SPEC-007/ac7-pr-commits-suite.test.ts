import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  commitWith,
  createRepo,
  expectRealOutput,
  mustGit,
  type RunResult,
  removeDir,
  runScript,
} from './support.ts';

const SCRIPT = 'scripts/ci/check-pr-commits.ts';

describe('AC7: pull request commits keep the acceptance suite apart', () => {
  let dir = '';
  let base = '';
  let source = '';
  let ownSuite = '';
  let otherSuite = '';
  let runs: { source: RunResult; ownSuite: RunResult; otherSuite: RunResult } | undefined;

  beforeAll(() => {
    dir = createRepo();
    base = commitWith(dir, 'chore: init', { 'README.md': '# fixture\n' });
    source = commitWith(dir, 'feat(SPEC-007): x', {
      'src/a.ts': 'export const a = 1;\n',
      'tests/acceptance/SPEC-007/a.test.ts': 'export {};\n',
    });
    ownSuite = commitWith(dir, 'test(SPEC-007): y', {
      'tests/acceptance/SPEC-007/b.test.ts': 'export {};\n',
    });
    otherSuite = commitWith(dir, 'test(SPEC-007): z', {
      'tests/acceptance/SPEC-003/c.test.ts': 'export {};\n',
    });
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  function runSingle(head: string, parent: string): RunResult {
    return runScript(dir, SCRIPT, ['--base', parent, '--head', head]);
  }

  function allRuns(): { source: RunResult; ownSuite: RunResult; otherSuite: RunResult } {
    if (runs === undefined) {
      const sourceParent = base;
      const ownParent = source;
      const otherParent = ownSuite;
      runs = {
        source: runSingle(source, sourceParent),
        ownSuite: runSingle(ownSuite, ownParent),
        otherSuite: runSingle(otherSuite, otherParent),
      };
    }
    return runs;
  }

  it('the three commits are single-commit ranges on top of the base', () => {
    expect(mustGit(dir, ['rev-parse', `${source}^`])).toBe(base);
    expect(mustGit(dir, ['rev-parse', `${ownSuite}^`])).toBe(source);
    expect(mustGit(dir, ['rev-parse', `${otherSuite}^`])).toBe(ownSuite);
  });

  it('(a) a source commit that also touches the suite exits 1', () => {
    const run = allRuns().source;
    expect(run.status).toBe(1);
    expectRealOutput(run);
    const named = [
      source.slice(0, 7),
      'feat(SPEC-007): x',
      'src/a.ts',
      'tests/acceptance/SPEC-007/a.test.ts',
    ];
    expect(named.some((text) => run.output.includes(text))).toBe(true);
  }, 10000);

  it('(b) a suite-only commit for its own spec exits 0', () => {
    const run = allRuns().ownSuite;
    expect(run.status).toBe(0);
    expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
  }, 10000);

  it('(c) a suite commit for another spec exits 1', () => {
    const run = allRuns().otherSuite;
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expect(run.output).toContain('tests/acceptance/SPEC-003/c.test.ts');
  }, 10000);
});
