// Pure CI checks: the branch policy for main and the report of a bad commit.
import { checkFiles, checkMessage, type StagedFile } from '../hooks/index.ts';

export function checkBranchPolicy(base: string, head: string): string[] {
  if (base !== 'main') return [];
  if (head === 'develop' || head.startsWith('hotfix/')) return [];
  return [`branch ${head} cannot be merged into main; only develop or hotfix/* can`];
}

/** The SPEC-003 message and file checks, without the branch rule. */
export function checkCommit(message: string, files: readonly StagedFile[]): string[] {
  return [...checkMessage(message), ...checkFiles(files)];
}

/** Lines for a bad commit: "<short sha> <subject>" then its problems; empty when clean. */
export function formatBadCommit(
  sha: string,
  subject: string,
  problems: readonly string[],
): string[] {
  if (problems.length === 0) return [];
  return [`${sha.slice(0, 7)} ${subject}`, ...problems.map((p) => `  ${p}`)];
}
