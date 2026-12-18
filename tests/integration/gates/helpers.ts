import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const configFiles = [
  'package.json',
  'tsconfig.json',
  'biome.json',
  'vitest.config.ts',
  '.gitignore',
  'AGENTS.md',
  'CLAUDE.md',
  'models.yaml',
];
const configDirs = ['scripts', 'src', 'schemas', 'docs/adr'];

export const goodSource = 'export const answer = 42;\n';
export const goodTest = [
  "import { expect, it } from 'vitest';",
  "import { answer } from '../../src/index.ts';",
  '',
  "it('works', () => {",
  '  expect(answer).toBe(42);',
  '});',
  '',
].join('\n');

export interface RunResult {
  code: number | null;
  output: string;
}

export interface Fixture {
  dir: string;
  run: (script: 'gate:fast' | 'gate:full') => RunResult;
  cleanup: () => void;
}

/** Builds a temporary project that reuses the repository's configs and node_modules. */
export function createFixture(extra: Record<string, string>): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'gate-fixture-'));
  for (const file of configFiles) {
    cpSync(join(repoRoot, file), join(dir, file));
  }
  for (const subdir of configDirs) {
    cpSync(join(repoRoot, subdir), join(dir, subdir), { recursive: true });
  }
  symlinkSync(join(repoRoot, 'node_modules'), join(dir, 'node_modules'), 'dir');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const files: Record<string, string> = {
    'src/index.ts': goodSource,
    'tests/unit/index.test.ts': goodTest,
    'tests/integration/ok.test.ts': goodTest,
    'tests/acceptance/SPEC-000/ok.test.ts': goodTest.replace('../../src', '../../../src'),
    ...extra,
  };
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return {
    dir,
    run(script) {
      const result = spawnSync('npm', ['run', script], { cwd: dir, encoding: 'utf8' });
      return { code: result.status, output: `${result.stdout}${result.stderr}` };
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Runs one script in a fresh fixture with the extra files, then removes it. */
export function runIn(
  extra: Record<string, string>,
  script: 'gate:fast' | 'gate:full' = 'gate:fast',
) {
  const fixture = createFixture(extra);
  try {
    return fixture.run(script);
  } finally {
    fixture.cleanup();
  }
}
