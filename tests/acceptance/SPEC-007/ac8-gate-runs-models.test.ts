import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  expectLineNaming,
  REPO_ROOT,
  readModels,
  roleField,
  withRoleField,
} from './support.ts';

// The repository as a whole: every top-level entry except node_modules and .git, and within tests/
// everything except the acceptance and integration suites (they are not part of the gate).
const EXCLUDED_TOP = new Set(['node_modules', '.git']);
const EXCLUDED_PATHS = new Set([
  join(REPO_ROOT, 'tests', 'acceptance'),
  join(REPO_ROOT, 'tests', 'integration'),
]);
const COPIED = readdirSync(REPO_ROOT).filter((name) => !EXCLUDED_TOP.has(name));

/** A temp copy of the repository with node_modules symlinked and the given models.yaml text. */
function gateCopy(modelsText: string): string {
  const dir = createDir('spec007-gate-');
  for (const name of COPIED) {
    cpSync(join(REPO_ROOT, name), join(dir, name), {
      recursive: true,
      filter: (src) => !EXCLUDED_PATHS.has(src),
    });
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
  // The repository copy is setup, so it runs in beforeAll and is not counted in the case limit.
  let repoCopy = '';
  beforeAll(() => {
    repoCopy = gateCopy(readFileSync(join(REPO_ROOT, 'models.yaml'), 'utf8'));
  }, 60_000);
  afterAll(() => {
    if (repoCopy !== '') {
      removeCopy(repoCopy);
    }
  });

  it('fails when the claude validator is the implementer model, and names the validator', () => {
    const implementerModel = roleField('claude', 'implementer', 'model');
    const broken = withRoleField(readModels(), 'claude', 'validator', 'model', implementerModel);
    expect(broken).not.toBe(readModels());
    const dir = gateCopy(broken);
    try {
      const run = runGateFast(dir);
      expect(run.status).not.toBe(0);
      expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
      expect(run.output.trim()).not.toBe('');
      expectLineNaming(run.output, ['validator']);
    } finally {
      removeCopy(dir);
    }
  }, 10000);

  it('passes with the repository models file', () => {
    const run = runGateFast(repoCopy);
    expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
    expect(run.status).toBe(0);
  }, 10000);
});
