import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LedgerError, verify } from '../ledger/index.ts';
import { latestTag, parseTag, specsIn } from './index.ts';
import type { ReleaseManifest, SpecState } from './types.ts';

export const versionPattern = /^v\d+\.\d+\.\d+$/;

export function manifestPath(root: string, version: string): string {
  return join(root, '.factory', 'releases', `${version}.json`);
}

function git(root: string, ...args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new LedgerError(`cannot read git history (git ${args[0]})`);
  }
}

export function ledgerState(root: string, id: string): SpecState {
  const last = verify(root, id).at(-1);
  if (!last) throw new LedgerError(`${id}: no ledger history`);
  return { issue: last.issue, merged: last.to === 'merged' };
}

function digestOf(body: Omit<ReleaseManifest, 'digest'>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

/**
 * Builds the batch manifest for `head`: the commit history since the previous release
 * tag, the specs named in it (each must be merged in its verified ledger) and their issues.
 */
export function buildManifest(
  root: string,
  version: string,
  head: string,
  extraIssues: number[],
  specState: (root: string, id: string) => SpecState,
): ReleaseManifest {
  if (!/^[0-9a-f]{40}$/.test(head)) throw new LedgerError('invalid develop head');
  try {
    git(root, 'cat-file', '-e', `${head}^{commit}`);
  } catch {
    throw new LedgerError(`develop head ${head} is not in the local repository; fetch develop`);
  }
  const tags = git(root, 'tag', '--list', 'v*', '--merged', head).split('\n').filter(Boolean);
  const previous = latestTag(tags);
  const prev = previous ? parseTag(previous) : null;
  const next = parseTag(version);
  if (prev && next && (next[0] - prev[0] || next[1] - prev[1] || next[2] - prev[2]) <= 0)
    throw new LedgerError(`${version} must be newer than the previous release ${previous}`);
  const raw = git(
    root,
    'log',
    '--reverse',
    '--format=%H%x1f%s%x1e',
    ...(previous ? [`${previous}..${head}`] : [head]),
  );
  const commits = raw
    .split('\x1e')
    .map((entry) => entry.replace(/^\n/, ''))
    .filter((entry) => entry.trim() !== '')
    .map((entry) => {
      const [sha = '', subject = ''] = entry.split('\x1f');
      return { sha, subject };
    });
  if (commits.length === 0) throw new LedgerError('no commits since the previous release');
  const specs = specsIn(commits.map(({ subject }) => ({ subject, body: '' }))).map((id) => {
    const state = specState(root, id);
    if (!state.merged) throw new LedgerError(`${id} is not merged in its verified ledger`);
    const own = commits
      .filter(({ subject }) => new RegExp(`\\b${id}\\b`).test(subject))
      .map(({ sha }) => sha);
    return { id, issue: state.issue, commits: own };
  });
  if (specs.length === 0)
    throw new LedgerError('no verified merged specs since the previous release');
  const issues = [...new Set([...specs.map(({ issue }) => issue), ...extraIssues])].sort(
    (a, b) => a - b,
  );
  const body = { version, previous, base: 'main' as const, head, commits, specs, issues };
  return { ...body, digest: digestOf(body) };
}

export function changelog(manifest: ReleaseManifest): string {
  const lines = manifest.commits.map(({ sha, subject }) => `- ${sha.slice(0, 7)} ${subject}`);
  return [
    `## Release ${manifest.version}`,
    '',
    `Changes since ${manifest.previous ?? 'the beginning'}:`,
    '',
    ...lines,
    '',
  ].join('\n');
}

export function writeManifest(root: string, manifest: ReleaseManifest): string {
  const file = manifestPath(root, manifest.version);
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  let current: string | undefined;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    current = undefined;
  }
  if (current !== text) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return file;
}

export function readManifest(root: string, version: string): ReleaseManifest {
  try {
    return JSON.parse(readFileSync(manifestPath(root, version), 'utf8')) as ReleaseManifest;
  } catch {
    throw new LedgerError(
      `no batch manifest for ${version}; run factory release prepare ${version}`,
    );
  }
}
