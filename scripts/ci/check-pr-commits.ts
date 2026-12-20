// Re-checks every commit of base..head with the commit hook rules:
//   node scripts/ci/check-pr-commits.ts --base <sha> --head <sha> [--target <branch>]
// With --target main (a release pull request) the protected-suite rule is skipped.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  checkCommit,
  checkProtectedSuite,
  formatBadCommit,
  protectedSuiteApplies,
} from '../../src/ci/index.ts';
import type { StagedFile } from '../../src/hooks/index.ts';

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const targetAt = args.indexOf('--target');
const target = value('--target');
if (targetAt >= 0 && (target === undefined || target.startsWith('--'))) {
  console.error('--target needs a branch name');
  process.exit(2);
}
const base = value('--base');
const head = value('--head');
if (!base || !head) {
  console.error('usage: check-pr-commits.ts --base <sha> --head <sha> [--target <branch>]');
  process.exit(2);
}

function git(...gitArgs: string[]): Buffer {
  return execFileSync('git', gitArgs, {
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

let shas: string[];
try {
  shas = git('rev-list', '--reverse', `${base}..${head}`)
    .toString('utf8')
    .split('\n')
    .filter(Boolean);
} catch {
  console.error(`cannot list the commits of ${base}..${head}`);
  process.exit(2);
}

// Versioned list of published commits that cannot be rewritten: { sha, reason, issue }.
function loadExceptions(): Map<string, { reason: string; issue: number }> {
  const file = new URL('commit-exceptions.json', import.meta.url);
  const fail = (why: string): never => {
    console.error(`scripts/ci/commit-exceptions.json: ${why}`);
    return process.exit(2);
  };
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fail('cannot read or parse the file');
  }
  if (!Array.isArray(data)) return fail('must be an array');
  const map = new Map<string, { reason: string; issue: number }>();
  for (const entry of data as unknown[]) {
    const e = entry as Record<string, unknown> | null;
    if (
      typeof e !== 'object' ||
      e === null ||
      typeof e.sha !== 'string' ||
      !/^[0-9a-f]{40}$/.test(e.sha) ||
      typeof e.reason !== 'string' ||
      e.reason.trim() === '' ||
      typeof e.issue !== 'number' ||
      !Number.isInteger(e.issue) ||
      e.issue < 1
    )
      return fail('each entry needs a 40-hex sha, a reason and an integer issue');
    map.set(e.sha, { reason: e.reason, issue: e.issue });
  }
  return map;
}
const exceptions = loadExceptions();

let bad = 0;
for (const sha of shas) {
  const skipped = exceptions.get(sha);
  if (skipped) {
    console.error(`skipped ${sha}: ${skipped.reason} (#${skipped.issue})`);
    continue;
  }
  const message = git('show', '-s', '--format=%B', sha).toString('utf8');
  const subject = git('show', '-s', '--format=%s', sha).toString('utf8').trim();
  const paths = git(
    'diff-tree',
    '--root',
    '--no-commit-id',
    '--name-only',
    '-r',
    '-z',
    '--diff-filter=AM',
    sha,
  )
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const files: StagedFile[] = paths.map((path) => {
    const buffer = git('cat-file', 'blob', `${sha}:${path}`);
    return {
      path,
      size: buffer.length,
      content: buffer.includes(0) ? null : buffer.toString('utf8'),
    };
  });
  const isMerge =
    git('rev-list', '--parents', '-n', '1', sha).toString('utf8').trim().split(' ').length > 2;
  const touched = git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', sha)
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const protectedSuite =
    isMerge || !protectedSuiteApplies(target) ? [] : checkProtectedSuite(subject, touched);
  const lines = formatBadCommit(sha, subject, [...checkCommit(message, files), ...protectedSuite]);
  if (lines.length > 0) {
    bad++;
    for (const line of lines) console.error(line);
  }
}
process.exitCode = bad > 0 ? 1 : 0;
