import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE_FRONT, expectRealProblems, REPO_ROOT, render, replaceLine } from './support.ts';

// The repository as a whole: every file git tracks (so no untracked local state), except the
// acceptance and integration suites (they are not part of the gate).
const EXCLUDED_DIRS = ['tests/acceptance/', 'tests/integration/'];
const COPIED = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((path) => path !== '' && !EXCLUDED_DIRS.some((excluded) => path.startsWith(excluded)))
  .filter((path) => existsSync(join(REPO_ROOT, path)));

const INVALID_NAME = 'SPEC-090-alpha.md';
const INVALID = render({ front: replaceLine(BASE_FRONT, 'risk:', ['risk: extreme']) });

/** A temp copy of the repository with node_modules symlinked, optionally holding an invalid spec. */
function gateCopy(withInvalidSpec: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec006-gate-'));
  for (const path of COPIED) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(REPO_ROOT, path), join(dir, path));
  }
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  if (withInvalidSpec) {
    mkdirSync(join(dir, 'docs', 'specs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'specs', INVALID_NAME), INVALID);
  }
  return dir;
}

function removeCopy(dir: string): void {
  unlinkSync(join(dir, 'node_modules'));
  rmSync(dir, { recursive: true, force: true });
}

function runGateFast(dir: string): { status: number | null; output: string } {
  const run = spawnSync('npm', ['run', 'gate:fast'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('AC8: the gate runs the spec check', () => {
  it('fails when docs/specs/ holds an invalid spec, and names it', () => {
    const dir = gateCopy(true);
    try {
      const run = runGateFast(dir);
      expect(run.status).not.toBe(0);
      expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
      expectRealProblems(run);
      expect(run.output).toContain(INVALID_NAME);
    } finally {
      removeCopy(dir);
    }
  }, 10000);

  describe('the gate after the invalid spec is removed', () => {
    let run: { status: number | null; output: string };
    let dir = '';

    beforeAll(() => {
      dir = gateCopy(true);
      unlinkSync(join(dir, 'docs', 'specs', INVALID_NAME));
      run = runGateFast(dir);
    }, 60000);

    afterAll(() => {
      if (dir) removeCopy(dir);
    });

    it('passes once the invalid spec is removed', () => {
      expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
      expect(run.status).toBe(0);
    }, 10000);
  });
});
