import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkpointFields, checkpointPath } from '../checkpoint/index.ts';

export function head(root: string): string {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const sha = result.stdout?.trim();
  if (result.status !== 0 || !sha || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('cannot capture git HEAD');
  }
  return sha;
}

export function acceptanceOnly(
  root: string,
  spec: string,
  base: string,
  candidate: string,
): boolean {
  if (!/^SPEC-\d{3}$/.test(spec) || ![base, candidate].every((sha) => /^[0-9a-f]{40}$/.test(sha)))
    return false;

  const git = (args: string[]) =>
    spawnSync('git', ['--no-replace-objects', ...args], { cwd: root, encoding: 'utf8' });
  const history = git(['rev-list', '--parents', `${base}..${candidate}`]);
  if (history.status !== 0 || !history.stdout.trim()) return false;

  const directory = `tests/acceptance/${spec}/`;
  let child = candidate;
  for (const line of history.stdout.trim().split('\n')) {
    const [commit, parent, ...otherParents] = line.split(' ');
    if (commit !== child || !parent || otherParents.length > 0) return false;
    const diff = git([
      'diff-tree',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      '--ignore-submodules=none',
      '-r',
      '-z',
      parent,
      commit,
    ]);
    if (diff.status !== 0 || !diff.stdout) return false;
    const paths = diff.stdout.split('\0');
    if (paths.pop() !== '' || paths.some((file) => !file.startsWith(directory))) return false;
    child = parent;
  }
  return child === base;
}

/** True when `candidate` is a commit whose parents are exactly `base` then `develop`. */
export function isUpdateMerge(
  root: string,
  base: string,
  develop: string,
  candidate: string,
): boolean {
  if (![base, develop, candidate].every((sha) => /^[0-9a-f]{40}$/.test(sha))) return false;
  const parents = spawnSync(
    'git',
    ['--no-replace-objects', 'rev-list', '--parents', '-n', '1', candidate],
    { cwd: root, encoding: 'utf8' },
  );
  return parents.status === 0 && parents.stdout.trim() === `${candidate} ${base} ${develop}`;
}

/** True when the file is a regular, factory-shaped checkpoint of `spec`, or absent. */
function generatedCheckpoint(root: string, spec: string): boolean {
  const file = join(root, checkpointPath(spec));
  try {
    if (!lstatSync(file).isFile()) return false;
    const text = readFileSync(file, 'utf8');
    const value = JSON.parse(text) as Record<string, unknown>;
    return (
      text.endsWith('\n') &&
      value.spec === spec &&
      JSON.stringify(Object.keys(value)) === JSON.stringify(checkpointFields)
    );
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

export function clean(root: string, ledger: string): void {
  const spec = /SPEC-\d{3}/.exec(ledger)?.[0] ?? '';
  const checkpoint = checkpointPath(spec);
  if (!generatedCheckpoint(root, spec)) throw new Error('gate requires a clean checkout');
  const result = spawnSync(
    'git',
    [
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      '.',
      `:(exclude,literal)${ledger}`,
      `:(exclude,literal)${ledger}.lock`,
      `:(exclude,literal)${checkpoint}`,
      `:(exclude,literal)${checkpoint}.tmp`,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0 || result.stdout !== '')
    throw new Error('gate requires a clean checkout');
}

export function runGate(root: string, ledger: string, gate: string, sha: string): number {
  clean(root, ledger);
  if (head(root) !== sha) throw new Error('HEAD changed before gate');
  const env = { ...process.env };
  delete env.GITHUB_APP_TOKEN;
  const result = spawnSync('npm', ['run', gate], { cwd: root, env, stdio: ['inherit', 2, 2] });
  if (result.status === null || result.error) throw new Error('missing gate exit code');
  if (head(root) !== sha) throw new Error('HEAD changed during gate');
  clean(root, ledger);
  return result.status;
}
