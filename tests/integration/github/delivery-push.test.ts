import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const spawned: { args: string[]; stdout: string; stderr: string }[] = [];
const hosted = 'https://github.com/owner/repo.git';
let bare = '';

// The production URL is fixed to github.com; point only that argument at a local bare repository.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawnSync: ((command: string, args: string[], options: never) => {
      const sent = args.map((arg) => (arg === hosted ? bare : arg));
      const result = actual.spawnSync(command, sent, options);
      spawned.push({
        args,
        stdout: String(result.stdout ?? ''),
        stderr: String(result.stderr ?? ''),
      });
      return result;
    }) as typeof actual.spawnSync,
  };
});

const { GitHubDelivery } = await import('../../../src/github/adapter.ts');

const token = 'delivery-launcher-value-9';
let local: string;
let sha: string;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}
const commitAll = (message: string) =>
  git(local, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qam', message);

beforeEach(() => {
  spawned.length = 0;
  local = mkdtempSync(join(tmpdir(), 'factory-delivery-local-'));
  bare = mkdtempSync(join(tmpdir(), 'factory-delivery-remote-'));
  git(bare, 'init', '-q', '--bare');
  git(local, 'init', '-q', '-b', 'main');
  writeFileSync(join(local, 'a.txt'), 'a\n');
  git(local, 'add', '.');
  commitAll('one');
  sha = git(local, 'rev-parse', 'HEAD');
});

afterEach(() => {
  rmSync(local, { recursive: true, force: true });
  rmSync(bare, { recursive: true, force: true });
});

const config = { owner: 'owner', repo: 'repo', appId: 1 };
const identityFetcher = (async (url: string | URL | Request) => {
  const target = String(url);
  const body = target.endsWith('/graphql')
    ? { data: { viewer: { login: 'factory[bot]' } } }
    : target.endsWith('/apps/factory')
      ? { id: 1, slug: 'factory' }
      : { repositories: [{ full_name: 'owner/repo' }] };
  return new Response(JSON.stringify(body));
}) as typeof fetch;

async function delivery() {
  const transport = new GitHubDelivery(local, config, token, identityFetcher);
  await transport.verifyIdentity(config);
  return transport;
}

test('GitHubDelivery.push publishes the commit without force and without leaking the token', async () => {
  await (await delivery()).push('spec/001-fixture', sha);
  expect(git(bare, 'rev-parse', 'refs/heads/spec/001-fixture')).toBe(sha);
  const push = spawned.find((call) => call.args.includes('push'));
  expect(push?.args).toContain(hosted);
  expect(push?.args).toContain(`${sha}:refs/heads/spec/001-fixture`);
  for (const call of spawned) {
    const text = call.args.join(' ');
    for (const arg of call.args) {
      expect(['--force', '-f', '--force-with-lease']).not.toContain(arg);
      expect(arg.startsWith('+')).toBe(false);
      expect(arg).not.toMatch(/^--force-with-lease=/);
    }
    expect(text).not.toContain(token);
    expect(call.stdout + call.stderr).not.toContain(token);
  }
});

test('GitHubDelivery.push refuses a non fast-forward update and leaves the remote alone', async () => {
  await (await delivery()).push('spec/001-fixture', sha);
  git(local, 'reset', '-q', '--hard', sha);
  writeFileSync(join(local, 'a.txt'), 'forked\n');
  commitAll('fork');
  const fork = git(local, 'rev-parse', 'HEAD');
  git(local, 'checkout', '-q', '-b', 'other', sha);
  writeFileSync(join(local, 'a.txt'), 'other\n');
  commitAll('other');
  await (await delivery()).push('spec/001-fixture', git(local, 'rev-parse', 'HEAD'));
  const before = git(bare, 'rev-parse', 'refs/heads/spec/001-fixture');
  const error = await (await delivery()).push('spec/001-fixture', fork).then(
    () => undefined,
    (e: unknown) => e as Error,
  );
  expect(error?.message).toMatch(/push failed/);
  expect(error?.message).not.toContain(token);
  expect(git(bare, 'rev-parse', 'refs/heads/spec/001-fixture')).toBe(before);
});

test('GitHubDelivery.push refuses an invalid ref before spawning git', async () => {
  await expect((await delivery()).push('main', sha)).rejects.toThrow(/Invalid/);
  expect(spawned).toHaveLength(0);
});
