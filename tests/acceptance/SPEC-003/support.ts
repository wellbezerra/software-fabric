import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Files = Record<string, string>;

export interface RunResult {
  readonly status: number | null;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

export const FEATURE_BRANCH = 'spec/999-x';
const COPIED = ['.githooks', 'scripts', 'src', 'package.json'] as const;

export const VALID_FILE = 'export const answer = 42;\n';
export const VALID_HEADER = 'feat: add hooks';

// Built at runtime so that this file never contains the literals the hooks refuse.
const glue = (...parts: string[]): string => parts.join('');
export const BIOME_IGNORE = glue('biome', '-ignore');
export const TS_NOCHECK = glue('@ts', '-nocheck');
export const GITHUB_TOKEN = glue('gh', 'p_', 'A'.repeat(36));
export const AI_TRAILER = glue('Co-Authored-', 'By: Claude Opus <noreply@anthropic.com>');
export const AI_BANNER = glue('\u{1F916} ', 'Generated with ', 'Claude Code');
export const HUMAN_TRAILER = 'Co-authored-by: Jane Doe <jane@example.com>';

export function removeFixture(dir: string): void {
  rmSync(join(dir, 'node_modules'), { force: true });
  rmSync(dir, { recursive: true, force: true });
}

function run(cwd: string, command: string, args: readonly string[]): RunResult {
  const result = spawnSync(command, [...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_update_notifier: 'false' },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function mustSucceed(result: RunResult, what: string): void {
  if (result.status !== 0) {
    throw new Error(`${what} failed: ${result.output}`);
  }
}

function populate(dir: string): void {
  for (const name of COPIED) {
    cpSync(join(REPO_ROOT, name), join(dir, name), { recursive: true });
  }
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
}

export function runGit(cwd: string, args: readonly string[]): RunResult {
  return run(cwd, 'git', args);
}

export function runPrepare(dir: string): RunResult {
  return run(dir, 'npm', ['run', '-s', 'prepare']);
}

/** A git repository with the hooks, on `branch`. Installs hooks unless told not to. */
export function createFixture(options: { branch?: string; install?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec003-'));
  try {
    populate(dir);
    mustSucceed(runGit(dir, ['init', '-q', '-b', options.branch ?? FEATURE_BRANCH]), 'git init');
    mustSucceed(runGit(dir, ['config', 'user.name', 'Test']), 'git config user.name');
    mustSucceed(runGit(dir, ['config', 'user.email', 'test@example.com']), 'git config email');
    mustSucceed(runGit(dir, ['config', 'commit.gpgsign', 'false']), 'git config gpgsign');
    if (options.install ?? true) {
      mustSucceed(runPrepare(dir), 'npm run prepare');
    }
  } catch (error) {
    removeFixture(dir);
    throw error;
  }
  return dir;
}

/** The same copied project, but not a git repository. */
export function createPlainDirectory(): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec003-'));
  try {
    populate(dir);
  } catch (error) {
    removeFixture(dir);
    throw error;
  }
  return dir;
}

export function writeFiles(dir: string, files: Files): void {
  for (const [name, body] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}

/** Writes a file and stages it. */
export function stageFile(dir: string, name: string, body: string = VALID_FILE): void {
  writeFiles(dir, { [name]: body });
  mustSucceed(runGit(dir, ['add', '--', name]), `git add ${name}`);
}

/** Removes a file from the index, keeping it on disk. */
export function unstage(dir: string, name: string): void {
  const args = ['rm', '-q', '--cached', '-f', '--ignore-unmatch', '--', name];
  mustSucceed(runGit(dir, args), 'unstage');
}

/** Plain `git commit`: `-m` for one line, `-F` for a message file otherwise. */
export function commit(dir: string, message: string): RunResult {
  if (message.includes('\n')) {
    const file = join(dir, '.git', 'SPEC003-MESSAGE');
    writeFileSync(file, message);
    return runGit(dir, ['commit', '-q', '-F', file]);
  }
  return runGit(dir, ['commit', '-q', '-m', message]);
}

/** Stages one file and commits it; unstages it again when the commit is refused. */
export function attemptCommit(
  dir: string,
  name: string,
  message: string,
  body: string = VALID_FILE,
): RunResult {
  stageFile(dir, name, body);
  const result = commit(dir, message);
  if (result.status !== 0) {
    unstage(dir, name);
  }
  return result;
}

export function commitCount(dir: string): number {
  return Number(runGit(dir, ['rev-list', '--all', '--count']).output.trim());
}

export function checkCommit(dir: string, messageFile: string, files: readonly string[]): RunResult {
  return run(dir, 'node', [
    'scripts/hooks/check-commit.ts',
    '--message',
    messageFile,
    '--files',
    ...files,
  ]);
}

export function outputLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
