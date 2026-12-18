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

const ACCEPTANCE = 'tests/acceptance/';

/** The protected-suite rule: a commit touching tests/acceptance/ touches only its own SPEC-NNN folder. */
/** A release pull request (target main) re-checks old batches, so the protected-suite rule is skipped. */
export function protectedSuiteApplies(target: string | undefined): boolean {
  return target !== 'main';
}

export function checkProtectedSuite(subject: string, paths: readonly string[]): string[] {
  if (!paths.some((p) => p.startsWith(ACCEPTANCE))) return [];
  const scope = /^[a-z]+\((SPEC-\d{3})\)!?:/.exec(subject)?.[1];
  const out: string[] = [];
  const outside = paths.filter((p) => !p.startsWith(ACCEPTANCE));
  for (const p of outside)
    out.push(`${p}: a commit that changes ${ACCEPTANCE} changes nothing else`);
  if (!scope) {
    out.push(`subject has no SPEC-NNN scope; ${ACCEPTANCE} changes need one`);
    return out;
  }
  for (const p of paths) {
    if (p.startsWith(ACCEPTANCE) && !p.startsWith(`${ACCEPTANCE}${scope}/`)) {
      out.push(`${p}: outside ${ACCEPTANCE}${scope}/`);
    }
  }
  return out;
}
