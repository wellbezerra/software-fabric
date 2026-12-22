import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesGlob } from 'node:path/posix';
import { COMMIT_TYPES, checkMessage } from '../hooks/message.ts';
import { head } from '../ledger/git.ts';
import { LedgerError } from '../ledger/index.ts';
import type { Packet } from './assignment.ts';
import { acceptance } from './paths.ts';

function git(cwd: string, args: string[]) {
  return spawnSync('git', ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_MERGE_AUTOEDIT: 'no' },
  });
}

const names = (out: string) => out.split('\0').filter(Boolean);
const lines = (out: string) => out.split('\n').filter(Boolean);

/** True when `sha` names a commit that exists in the repository of `root`. */
export function hasCommit(root: string, sha: string): boolean {
  return git(root, ['cat-file', '-e', `${sha}^{commit}`]).status === 0;
}

export interface AutoMerge {
  /** The paths git leaves unmerged, sorted. */
  conflicts: string[];
  /** The tree of git's automatic merge, conflict markers included. */
  tree: string;
}

/**
 * Merges `develop` into `base` in a temporary worktree and returns the unmerged paths and the
 * resulting tree. The checkout of `root` is never touched; the temporary worktree is removed.
 */
export function autoMerge(root: string, base: string, develop: string): AutoMerge {
  const dir = mkdtempSync(join(tmpdir(), 'factory-merge-'));
  try {
    const added = git(root, ['worktree', 'add', '--detach', '--force', dir, base]);
    if (added.status !== 0)
      throw new LedgerError(`cannot prepare a temporary merge of develop: ${added.stderr.trim()}`);
    const merged = git(dir, ['merge', '--no-commit', '--no-ff', '--no-verify', develop]);
    const conflicts = names(
      git(dir, ['diff', '--name-only', '--diff-filter=U', '-z']).stdout,
    ).sort();
    if (merged.status !== 0 && conflicts.length === 0)
      throw new LedgerError(
        `cannot merge develop ${develop} into ${base}: ${(merged.stderr || merged.stdout).trim()}`,
      );
    if (git(dir, ['add', '-A']).status !== 0)
      throw new LedgerError('cannot stage the temporary merge of develop');
    const tree = git(dir, ['write-tree']);
    if (tree.status !== 0) throw new LedgerError('cannot write the temporary merge tree');
    return { conflicts, tree: tree.stdout.trim() };
  } finally {
    git(root, ['worktree', 'remove', '--force', dir]);
    rmSync(dir, { recursive: true, force: true });
    git(root, ['worktree', 'prune']);
  }
}

interface DeliveredResult {
  status?: string;
  deviations?: { path: string; reason: string }[];
}

const isMergeOf = (root: string, sha: string, base: string, develop: string) =>
  git(root, ['rev-list', '--parents', '-n', '1', sha]).stdout.trim() ===
  `${sha} ${base} ${develop}`;

/** Paths that differ between git's automatic merge of the update parents and `sha`. */
function differing(root: string, packet: Packet, sha: string): string[] {
  const update = packet.update;
  if (!update) return [];
  const merge = autoMerge(root, packet.base_sha, update.develop_sha);
  const diff = git(root, [
    'diff-tree',
    '-r',
    '--name-only',
    '--no-renames',
    '-z',
    merge.tree,
    `${sha}^{tree}`,
  ]);
  if (diff.status !== 0)
    throw new LedgerError('cannot compare the update with the automatic merge');
  return names(diff.stdout);
}

/**
 * Why the delivery of an update packet is refused; undefined when it is accepted. A READY delivery
 * is a Conventional Commits merge commit of `base_sha` then the recorded develop SHA whose tree
 * differs from git's automatic merge only inside the writes and keeps the acceptance suite of the
 * first parent. A BLOCKED one leaves HEAD at `base_sha` and the checkout clean. Messages start with
 * `update delivery`.
 */
export function updateDeliveryProblem(
  root: string,
  packet: Packet,
  result: DeliveredResult,
): string | undefined {
  const update = packet.update;
  if (!update) return undefined;
  const refuse = (why: string) => `update delivery ${why}`;
  const sha = head(root);
  if ((result.deviations?.length ?? 0) > 0) return refuse('declares deviations');
  if (git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0)
    return refuse('leaves a merge in progress');
  const dirty = lines(git(root, ['status', '--porcelain', '--untracked-files=all']).stdout)
    .map((line) => line.slice(3))
    .filter((path) => !/^docs\/(?:ledger|checkpoints)\//.test(path));
  if (dirty.length > 0) return refuse(`leaves uncommitted changes: ${dirty.join(', ')}`);
  if (result.status === 'BLOCKED')
    return sha === packet.base_sha
      ? undefined
      : refuse(`is BLOCKED but HEAD moved from ${packet.base_sha}`);
  if (!isMergeOf(root, sha, packet.base_sha, update.develop_sha))
    return refuse(`is not a merge of ${packet.base_sha} and ${update.develop_sha}`);
  const message = git(root, ['log', '-1', '--format=%B', sha]).stdout;
  const problems = checkMessage(message);
  const header = message.split('\n').find((line) => line.trim() !== '') ?? '';
  // checkMessage lets git's own "Merge ..." headers through; an update merge must be Conventional.
  if (
    problems.length === 0 &&
    !new RegExp(`^(?:${COMMIT_TYPES.join('|')})(?:\\([^)]+\\))?!?: \\S`).test(header)
  )
    problems.push(`commit message header: "${header}" must be type(scope): subject`);
  if (problems.length > 0) return refuse(problems.join('; '));
  const suite = git(root, [
    'diff-tree',
    '-r',
    '--name-only',
    '--no-renames',
    '-z',
    packet.base_sha,
    sha,
    '--',
    `${acceptance}/${packet.spec}`,
  ]);
  if (names(suite.stdout).length > 0) return refuse(`changes ${acceptance}/${packet.spec}`);
  const outside = differing(root, packet, sha).filter(
    (path) => !packet.writes.some((glob) => matchesGlob(path, glob)),
  );
  if (outside.length > 0)
    return refuse(
      `differs from the automatic merge outside the writes: ${outside.sort().join(', ')}`,
    );
  return undefined;
}

/**
 * Paths a session changed without being a violation: those that the update merge brought in, equal
 * at HEAD to git's automatic merge and untouched in the working tree.
 */
export function mergedPaths(root: string, packet: Packet): Set<string> {
  const update = packet.update;
  const exempt = new Set<string>();
  if (!update) return exempt;
  try {
    const sha = head(root);
    if (!isMergeOf(root, sha, packet.base_sha, update.develop_sha)) return exempt;
    const differs = new Set(differing(root, packet, sha));
    const changed = names(
      git(root, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', packet.base_sha, sha])
        .stdout,
    );
    const dirty = new Set(
      lines(git(root, ['status', '--porcelain', '--untracked-files=all']).stdout).map((line) =>
        line.slice(3),
      ),
    );
    for (const path of changed) if (!differs.has(path) && !dirty.has(path)) exempt.add(path);
  } catch {
    return new Set();
  }
  return exempt;
}
