import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isBranch, isSha } from './policy.ts';

export function pushCommit(
  root: string,
  repository: string,
  branch: string,
  sha: string,
  token: string,
): void {
  if (!isBranch(branch) || !isSha(sha)) throw new Error('Invalid spec ref for publication');
  const dir = mkdtempSync(join(tmpdir(), 'factory-git-'));
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
  };
  const git = (cwd: string, args: string[], overrides = {}) =>
    spawnSync('git', ['--no-replace-objects', ...args], {
      cwd,
      env: { ...env, ...overrides },
      encoding: 'utf8',
      timeout: 120_000,
    });
  try {
    const objects = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
    if (objects.status !== 0 || !objects.stdout.trim())
      throw new Error('Cannot locate local Git objects');
    if (git(dir, ['init', '--bare', '--template=']).status !== 0) {
      throw new Error('Cannot initialize temporary Git transport');
    }
    const result = git(
      dir,
      [
        '-c',
        'credential.helper=',
        '-c',
        'credential.helper=!f() { if test "$1" = get; then printf "username=x-access-token\\npassword=%s\\n" "$GITHUB_APP_TOKEN"; fi; }; f',
        '-c',
        'http.followRedirects=false',
        'push',
        repository,
        `${sha}:refs/heads/${branch}`,
      ],
      {
        GITHUB_APP_TOKEN: token,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: objects.stdout.trim(),
      },
    );
    if (result.status !== 0) {
      throw new Error(
        'GitHub App push failed. Check installation permissions and remote branch history before retrying.',
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
