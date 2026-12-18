import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Files = Record<string, string>;

export interface GateRun {
  readonly status: number | null;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

const CONFIG_FILES = ['package.json', 'tsconfig.json', 'models.yaml'];
const LINT_CONFIG_FILES = ['biome.json', 'vitest.config.ts'];
// Since SPEC-002, gate:fast also runs check:docs, which needs the rules files and its script.
const DOCS_PATHS = ['AGENTS.md', 'CLAUDE.md', 'docs/adr', 'scripts', 'src', 'schemas'];

export const VALID_SRC = 'export const answer = 42;\n';

export const PASSING_UNIT_TEST = `import { describe, expect, it } from 'vitest';

describe('baseline', () => {
  it('passes', () => {
    expect(1 + 1).toBe(2);
  });
});
`;

export function removeFixture(dir: string): void {
  rmSync(join(dir, 'node_modules'), { force: true });
  rmSync(dir, { recursive: true, force: true });
}

export function createFixture(files: Files): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec001-'));
  try {
    const modules = join(REPO_ROOT, 'node_modules');
    for (const name of [...CONFIG_FILES, ...LINT_CONFIG_FILES]) {
      copyFileSync(join(REPO_ROOT, name), join(dir, name));
    }
    for (const path of DOCS_PATHS) {
      cpSync(join(REPO_ROOT, path), join(dir, path), { recursive: true });
    }
    symlinkSync(modules, join(dir, 'node_modules'), 'dir');
    const git = spawnSync('git', ['init', '-q'], { cwd: dir });
    if (git.status !== 0) {
      throw new Error(`git init failed in ${dir}`);
    }
    const defaults: Files = {
      'src/index.ts': VALID_SRC,
      'tests/unit/baseline.test.ts': PASSING_UNIT_TEST,
    };
    for (const [name, body] of Object.entries({ ...defaults, ...files })) {
      const target = join(dir, name);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, body);
    }
  } catch (error) {
    removeFixture(dir);
    throw error;
  }
  return dir;
}

export function withFixture<T>(files: Files, use: (dir: string) => T): T {
  const dir = createFixture(files);
  try {
    return use(dir);
  } finally {
    removeFixture(dir);
  }
}

export function runScript(cwd: string, script: string): GateRun {
  const run = spawnSync('npm', ['run', script], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

export function runGate(files: Files, script: string): GateRun {
  return withFixture(files, (dir) => runScript(dir, script));
}
