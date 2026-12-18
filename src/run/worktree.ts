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
