import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawned: { args: string[]; stdout: string; stderr: string }[] = [];

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: ((command: string, args: string[], options: never) => {
      const result = actual.spawnSync(command, args, options);
      spawned.push({
        args,
        stdout: String(result.stdout ?? ''),
        stderr: String(result.stderr ?? ''),
      });
      return result;
    }) as typeof actual.spawnSync,
  };
});

const { pushCommit } = await import('../../../src/github/push.ts');

const token = 'launcher-supplied-value-123';
let local: string;
let remote: string;
let sha: string;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

beforeEach(() => {
  spawned.length = 0;
  local = mkdtempSync(join(tmpdir(), 'factory-push-local-'));
  remote = mkdtempSync(join(tmpdir(), 'factory-push-remote-'));
  git(remote, 'init', '-q', '--bare');
  git(local, 'init', '-q', '-b', 'main');
  writeFileSync(join(local, 'a.txt'), 'a\n');
  git(local, 'add', '.');
  git(local, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qm', 'one');
  sha = git(local, 'rev-parse', 'HEAD');
});

afterEach(() => {
  rmSync(local, { recursive: true, force: true });
  rmSync(remote, { recursive: true, force: true });
});

describe('pushCommit', () => {
  it('pushes a commit to the spec ref without force and without leaking the token', () => {
    pushCommit(local, remote, 'spec/001-fixture', sha, token);
    expect(git(remote, 'rev-parse', 'refs/heads/spec/001-fixture')).toBe(sha);
    const push = spawned.find((call) => call.args.includes('push'));
    expect(push).toBeDefined();
    for (const call of spawned) {
      const text = call.args.join(' ');
      expect(text).not.toMatch(/--force|-f\b|--force-with-lease|\+refs|\+[0-9a-f]{40}/);
      expect(text).not.toContain(token);
      expect(call.stdout + call.stderr).not.toContain(token);
    }
    expect(push?.args).toContain(`${sha}:refs/heads/spec/001-fixture`);
  });

  it('is repeatable and refuses a non fast-forward update instead of forcing it', () => {
    pushCommit(local, remote, 'spec/001-fixture', sha, token);
    pushCommit(local, remote, 'spec/001-fixture', sha, token);
    writeFileSync(join(local, 'a.txt'), 'b\n');
    git(local, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qam', 'two');
    pushCommit(local, remote, 'spec/001-fixture', git(local, 'rev-parse', 'HEAD'), token);
    git(local, 'reset', '-q', '--hard', sha);
    writeFileSync(join(local, 'a.txt'), 'c\n');
    git(local, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qam', 'fork');
    const before = git(remote, 'rev-parse', 'refs/heads/spec/001-fixture');
    expect(() =>
      pushCommit(local, remote, 'spec/001-fixture', git(local, 'rev-parse', 'HEAD'), token),
    ).toThrow(/push failed/);
    expect(git(remote, 'rev-parse', 'refs/heads/spec/001-fixture')).toBe(before);
  });

  it('never exposes the token in the failure message', () => {
    let failure: unknown;
    try {
      pushCommit(local, join(remote, 'missing'), 'spec/001-fixture', sha, token);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/push failed/);
    expect((failure as Error).message).not.toContain(token);
    for (const call of spawned) expect(call.stdout + call.stderr).not.toContain(token);
  });

  it('refuses invalid refs and commits before spawning git', () => {
    expect(() => pushCommit(local, remote, 'main', sha, token)).toThrow(/Invalid/);
    expect(() => pushCommit(local, remote, 'spec/001-fixture', 'HEAD', token)).toThrow(/Invalid/);
    expect(spawned).toHaveLength(0);
  });
});
