import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  expectLineNaming,
  REPO_ROOT,
  readModels,
  roleField,
  withRoleField,
} from './support.ts';

// The repository as a whole: every file git tracks (so no untracked local state), except the
// acceptance and integration suites (they are not part of the gate).
const EXCLUDED_DIRS = ['tests/acceptance/', 'tests/integration/'];
const COPIED = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((path) => path !== '' && !EXCLUDED_DIRS.some((excluded) => path.startsWith(excluded)))
  .filter((path) => existsSync(join(REPO_ROOT, path)));

/** A temp copy of the repository with node_modules symlinked and the given models.yaml text. */
function gateCopy(modelsText: string): string {
  const dir = createDir('spec007-gate-');
  for (const path of COPIED) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(REPO_ROOT, path), join(dir, path));
  }
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, 'docs', 'specs'), { recursive: true });
  writeFileSync(join(dir, 'models.yaml'), modelsText);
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

describe('AC8: the gate runs the models check', () => {
  // Copy and gate run are setup: they run in beforeAll, so the cases only assert.
  describe('with the claude validator set to the implementer model', () => {
    let broken = '';
    let copy = '';
    let run: { status: number | null; output: string };
    beforeAll(() => {
      const implementerModel = roleField('claude', 'implementer', 'model');
      broken = withRoleField(readModels(), 'claude', 'validator', 'model', implementerModel);
      copy = gateCopy(broken);
      run = runGateFast(copy);
    }, 60_000);
    afterAll(() => {
      if (copy !== '') {
        removeCopy(copy);
      }
    });

    it('fails when the claude validator is the implementer model, and names the validator', () => {
      expect(broken).not.toBe(readModels());
      expect(run.status).not.toBe(0);
      expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
      expect(run.output.trim()).not.toBe('');
      expectLineNaming(run.output, ['validator']);
    }, 10000);
  });

  describe('with the repository models file', () => {
    let copy = '';
    let run: { status: number | null; output: string };
    beforeAll(() => {
      copy = gateCopy(readFileSync(join(REPO_ROOT, 'models.yaml'), 'utf8'));
      run = runGateFast(copy);
    }, 60_000);
    afterAll(() => {
      if (copy !== '') {
        removeCopy(copy);
      }
    });

    it('passes with the repository models file', () => {
      expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
      expect(run.status).toBe(0);
    }, 10000);
  });
});
