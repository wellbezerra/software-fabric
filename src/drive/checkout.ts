import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { LedgerError, verifyHistory } from '../ledger/index.ts';
import { exists, specFiles } from '../workflow/repository.ts';

function git(cwd: string, args: string[]) {
  return spawnSync('git', ['--no-replace-objects', ...args], { cwd, encoding: 'utf8' });
}

const ledgerFile = (root: string, id: string) => join(root, 'docs/ledger', `${id}.jsonl`);

/** The branch `spec/NNN-<slug>` of a spec; the slug comes from the spec file name. */
export function specBranch(root: string, id: string): string {
  const file = specFiles(root, id)[0] ?? '';
  const slug = /^docs\/specs\/SPEC-\d{3}-(.+)\.md$/.exec(file)?.[1];
  if (!slug) throw new LedgerError(`${id}: cannot derive the branch from the spec file name`);
  return `spec/${id.slice(5)}-${slug}`;
}

function copyLedger(spec: string, id: string, bytes: Buffer): void {
  const target = ledgerFile(spec, id);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes, { flag: 'wx' });
  try {
    verifyHistory(spec, id);
  } catch (error) {
    throw new LedgerError(
      `copied ledger of ${id} does not verify in the spec checkout: ${(error as Error).message}`,
    );
  }
}

/** Links the main `node_modules` into a fresh checkout as an ignored entry, so its gates can run. */
function linkDependencies(root: string, path: string): void {
  const modules = join(root, 'node_modules');
  if (!exists(modules)) return;
  symlinkSync(realpathSync(modules), join(path, 'node_modules'), 'dir');
  const excludeFile = git(path, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'info/exclude',
  ]);
  const file = excludeFile.stdout.trim();
  if (excludeFile.status !== 0 || !file) return;
  mkdirSync(dirname(file), { recursive: true });
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // No exclude file yet.
  }
  if (!text.split('\n').includes('/node_modules'))
    appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}/node_modules\n`);
}

/**
 * Returns the spec checkout `.factory/worktrees/SPEC-NNN` on `spec/NNN-<slug>`. The first call
 * creates it from HEAD of the main checkout and copies the verified ledger into it. Later calls
 * require the main ledger to be a prefix of the checkout ledger. The main checkout working tree
 * and ledger are never modified.
 */
export function ensureSpecCheckout(root: string, id: string): string {
  const branch = specBranch(root, id);
  verifyHistory(root, id);
  const mainBytes = readFileSync(ledgerFile(root, id));
  const path = join(root, '.factory/worktrees', id);
  if (!exists(path)) {
    mkdirSync(dirname(path), { recursive: true });
    const known =
      git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
    const added = git(
      root,
      known ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, 'HEAD'],
    );
    if (added.status !== 0)
      throw new LedgerError(`cannot create the spec checkout for ${id}: ${added.stderr.trim()}`);
    copyLedger(path, id, mainBytes);
    linkDependencies(root, path);
    return path;
  }
  const top = git(path, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || top.stdout.trim() !== realpathSync(path))
    throw new LedgerError(`${path} exists and is not a git worktree`);
  const current = git(path, ['branch', '--show-current']).stdout.trim();
  if (current !== branch)
    throw new LedgerError(
      `spec checkout of ${id} is on ${current || 'a detached HEAD'}, not ${branch}`,
    );
  if (!exists(ledgerFile(path, id))) {
    copyLedger(path, id, mainBytes);
    return path;
  }
  const own = readFileSync(ledgerFile(path, id));
  if (own.length < mainBytes.length || !own.subarray(0, mainBytes.length).equals(mainBytes))
    throw new LedgerError(
      `${id}: the main ledger is not a prefix of the spec checkout ledger; refusing to drive`,
    );
  return path;
}
