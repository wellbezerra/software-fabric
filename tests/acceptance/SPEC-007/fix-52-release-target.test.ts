import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commitWith, createRepo, removeDir } from './support.ts';

const CHECK_SCRIPT = fileURLToPath(
  new URL('../../../scripts/ci/check-pr-commits.ts', import.meta.url),
);
const MODULE_ERROR = /Cannot find module|ERR_MODULE_NOT_FOUND/;

interface Run {
  readonly status: number | null;
  readonly output: string;
}

/** Runs the commit check with the temp repository as cwd, so the SHAs resolve. */
function runCheck(cwd: string, args: readonly string[]): Run {
  const result = spawnSync('node', [CHECK_SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  };
}

/** A failing run must print something real, not a missing-module error. */
function expectRealOutput(run: Run): void {
  expect(run.output).not.toMatch(MODULE_ERROR);
  expect(run.output.trim()).not.toBe('');
}

describe('SPEC-007 issue 52: release target for check-pr-commits', () => {
  let dir = '';
  let base = '';
  let mixed = '';
  let wip = '';

  beforeAll(() => {
    dir = createRepo();
    base = commitWith(dir, 'chore: init', { 'README.md': '# fixture\n' });
    // Single commit mixing a source file with the acceptance suite of its own spec.
    mixed = commitWith(dir, 'feat(SPEC-007): x', {
      'src/a.ts': 'export const a = 1;\n',
      'tests/acceptance/SPEC-007/a.test.ts': 'export {};\n',
    });
    // Clean source-only commit whose header is `wip`: only the message rule can fail it.
    wip = commitWith(dir, 'wip', {
      'src/b.ts': 'export const b = 2;\n',
    });
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  // Item 1: the protected-suite rule applies to every target except main.
  it('item 1: a mixed suite commit exits 1 without --target', () => {
    const run = runCheck(dir, ['--base', base, '--head', mixed]);
    expect(run.status).toBe(1);
    expectRealOutput(run);
  }, 10000);

  it('item 1: a mixed suite commit exits 1 with --target develop', () => {
    const run = runCheck(dir, ['--base', base, '--head', mixed, '--target', 'develop']);
    expect(run.status).toBe(1);
    expectRealOutput(run);
  }, 10000);

  it('item 1: a mixed suite commit exits 0 with --target main', () => {
    const run = runCheck(dir, ['--base', base, '--head', mixed, '--target', 'main']);
    expect(run.status).toBe(0);
    expect(run.output).not.toMatch(MODULE_ERROR);
  }, 10000);

  // Item 2: with --target main, the message rules still apply.
  it('item 2: a wip header exits 1 with --target main', () => {
    const run = runCheck(dir, ['--base', mixed, '--head', wip, '--target', 'main']);
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expect(run.output).toContain('wip');
  }, 10000);

  // Item 4: a flag without a value is a usage error.
  it('item 4: --target without a value exits 2', () => {
    const run = runCheck(dir, ['--base', base, '--head', mixed, '--target']);
    expect(run.status).toBe(2);
    expectRealOutput(run);
  }, 10000);
});

// Item 3 (the repository's own origin/main..origin/develop range) depends on remote refs,
// so it is not covered here.
