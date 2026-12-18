import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LedgerError } from '../ledger/index.ts';
import { exists } from '../workflow/repository.ts';

function git(cwd: string, args: string[]) {
  return spawnSync('git', ['--no-replace-objects', ...args], { cwd, encoding: 'utf8' });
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
 * Lists every path that changed in the worktree since `before` (a commit): committed, staged,
 * unstaged and untracked, without gitignored files. Returns null when git fails.
 */
export function changedSince(path: string, before: string): string[] | null {
  const tracked = git(path, ['diff', '--name-only', '--no-renames', '-z', before, '--']);
  const untracked = git(path, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (tracked.status !== 0 || untracked.status !== 0) return null;
  const names = `${tracked.stdout}${untracked.stdout}`.split('\0').filter((name) => name !== '');
  return [...new Set(names)].sort();
}
