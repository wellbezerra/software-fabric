import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { LedgerError } from '../ledger/index.ts';
import { exists } from '../workflow/repository.ts';

function git(cwd: string, args: string[]) {
  return spawnSync('git', ['--no-replace-objects', ...args], { cwd, encoding: 'utf8' });
}

/** True when `root` is the spec checkout `.factory/worktrees/<id>` made by `factory drive`. */
export function isSpecWorktree(root: string, id: string): boolean {
  const parts = resolve(root).split(sep);
  return parts.at(-1) === id && parts.at(-2) === 'worktrees' && parts.at(-3) === '.factory';
}

/**
 * Prepares `.factory/worktrees/<id>` at `base`. Creates it when absent. Reuses it when its HEAD
 * descends from `base`. A clean worktree at an unrelated HEAD is moved to `base`; a dirty one
 * refuses. The main checkout is never modified. Returns the worktree path.
 */
export function prepareWorktree(root: string, id: string, base: string): string {
  const path = join(root, '.factory/worktrees', id);
  if (!exists(path)) {
    mkdirSync(dirname(path), { recursive: true });
    const added = git(root, ['worktree', 'add', '--detach', path, base]);
    if (added.status !== 0) throw new LedgerError(`cannot create worktree for ${id}`);
    return path;
  }
  const top = git(path, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || top.stdout.trim() !== path)
    throw new LedgerError(`${path} exists and is not a git worktree`);
  const descends = git(path, ['merge-base', '--is-ancestor', base, 'HEAD']).status === 0;
  if (descends) return path;
  const dirty = git(path, ['status', '--porcelain']);
  if (dirty.status !== 0 || dirty.stdout.trim() !== '')
    throw new LedgerError(`worktree ${id} is dirty and its HEAD does not descend from the base`);
  if (git(path, ['checkout', '--detach', base]).status !== 0)
    throw new LedgerError(`cannot move worktree ${id} to the base`);
  return path;
}

/** The current HEAD commit of the worktree at `path`, or null when git fails. */
export function headOf(path: string): string | null {
  const head = git(path, ['rev-parse', 'HEAD']);
  return head.status === 0 ? head.stdout.trim() : null;
}

/**
 * The absolute git dir and absolute common git dir of the worktree at `path` (equal for a plain
 * checkout), or null when git cannot resolve them.
 */
export function gitDirs(path: string): { gitDir: string; commonDir: string } | null {
  const dir = git(path, ['rev-parse', '--absolute-git-dir']);
  const common = git(path, ['rev-parse', '--git-common-dir']);
  if (dir.status !== 0 || common.status !== 0) return null;
  const gitDir = dir.stdout.trim();
  const commonDir = resolve(path, common.stdout.trim());
  return gitDir === '' || common.stdout.trim() === '' ? null : { gitDir, commonDir };
}

/** Gitignored files of a worktree with a size and mtime fingerprint, keyed by path. */
export type IgnoredSnapshot = ReadonlyMap<string, string>;

const nulList = (out: string) => out.split('\0').filter((name) => name !== '');

/** Snapshots the gitignored files of the worktree at `path`. Returns null when git fails. */
export function snapshotIgnored(path: string): IgnoredSnapshot | null {
  const listed = git(path, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']);
  if (listed.status !== 0) return null;
  const snapshot = new Map<string, string>();
  for (const name of nulList(listed.stdout)) {
    try {
      const stat = lstatSync(join(path, name));
      snapshot.set(name, `${stat.size}:${stat.mtimeMs}`);
    } catch {
      // Vanished while listing: it is absent now.
    }
  }
  return snapshot;
}

/**
 * Lists every path that changed in the worktree since `before` (a commit): the net diff, every
 * path touched by a commit made since (even if later deleted), staged, unstaged and untracked
 * files, and every gitignored file that is new, changed or removed since `ignoredBefore`.
 * Returns null when git fails or a snapshot cannot be taken.
 */
export function changedSince(
  path: string,
  before: string,
  ignoredBefore: IgnoredSnapshot,
): string[] | null {
  const tracked = git(path, ['diff', '--name-only', '--no-renames', '-z', before, '--']);
  const untracked = git(path, ['ls-files', '--others', '--exclude-standard', '-z']);
  const log = git(path, [
    'log',
    '--name-only',
    '--no-renames',
    '--format=',
    '-z',
    `${before}..HEAD`,
  ]);
  const ignoredNow = snapshotIgnored(path);
  if (tracked.status !== 0 || untracked.status !== 0 || log.status !== 0 || ignoredNow === null)
    return null;
  const names = [...nulList(tracked.stdout), ...nulList(untracked.stdout), ...nulList(log.stdout)];
  for (const [name, print] of ignoredNow) if (ignoredBefore.get(name) !== print) names.push(name);
  for (const name of ignoredBefore.keys()) if (!ignoredNow.has(name)) names.push(name);
  return [...new Set(names)].sort();
}

/** Size and sha256 of every file under `<root>/.factory`, keyed by path relative to `root`. */
export function snapshotFactory(root: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isSymbolicLink()) found.set(path, 'symlink');
      else {
        try {
          const bytes = readFileSync(join(root, path));
          found.set(path, `${bytes.length}:${createHash('sha256').update(bytes).digest('hex')}`);
        } catch {
          found.set(path, 'unreadable');
        }
      }
    }
  };
  walk('.factory');
  return found;
}

/** Paths added, changed or removed between two {@link snapshotFactory} snapshots, sorted. */
export function changedFactory(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  const names = new Set<string>();
  for (const [name, print] of after) if (before.get(name) !== print) names.add(name);
  for (const name of before.keys()) if (!after.has(name)) names.add(name);
  return [...names].sort();
}

/**
 * Size and mtime of every entry under the target of a `node_modules` symlink in `root`, keyed
 * `node_modules/<relative path>`, without following nested symlinks. Null when `node_modules` is
 * absent or not a symlink. The walk is the factory's own check of writes through the link.
 */
export function snapshotLinked(root: string): ReadonlyMap<string, string> | null {
  const link = join(root, 'node_modules');
  let target: string;
  try {
    if (!lstatSync(link).isSymbolicLink()) return null;
    target = realpathSync(link);
  } catch {
    return null;
  }
  const found = new Map<string, string>();
  const walk = (dir: string, prefix: string) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const key = `${prefix}/${entry.name}`;
      try {
        const stat = lstatSync(path);
        found.set(key, `${stat.size}:${stat.mtimeMs}`);
        if (entry.isDirectory()) walk(path, key);
      } catch {
        // Vanished while walking: it is absent now.
      }
    }
  };
  walk(target, 'node_modules');
  return found;
}
