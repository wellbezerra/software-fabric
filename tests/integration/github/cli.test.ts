import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import type { DeliveryTransport, PullRequest } from '../../../src/github/index.ts';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';
import { evidenceProblem } from '../../../src/ledger/state.ts';
import { deliveryCommand } from '../../../src/workflow/delivery.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemas = loadSchemas(join(root, 'schemas'));
const spec = 'SPEC-009';
const issue = 12;
const branch = 'spec/009-workflow-cli';
const launcherValue = 'launcher-supplied-value-123';
let cwd: string;

function factory(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), ...args], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function commit(path: string) {
  git('add', '--', path);
  git('-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qm', 'fixture');
  return git('rev-parse', 'HEAD');
}

function next() {
  const result = factory(['next', spec]);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as { result_path: string; model: string; role: string };
}

function writeResult(packet: ReturnType<typeof next>, fields: Record<string, unknown>) {
  const target = join(cwd, packet.result_path);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(
    target,
    JSON.stringify({
      schema: 'result.v1',
      spec,
      role: packet.role,
      model: packet.model,
      tool: 'test',
      head_sha: git('rev-parse', 'HEAD'),
      started_at: '2026-12-18T10:00:00Z',
      duration_ms: 1,
      ...fields,
    }),
  );
}

function submit() {
  const result = factory(['submit', spec]);
  expect(result.status, result.stderr).toBe(0);
}

function buildAwaitingMerge(pr: number) {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  const { tip } = verifyHistory(cwd, spec);
  transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
  writeResult(next(), { status: 'READY', files: [], gates: [], deviations: [] });
  submit();
  const validator = next();
  mkdirSync(join(cwd, `tests/acceptance/${spec}`), { recursive: true });
  writeFileSync(join(cwd, `tests/acceptance/${spec}/fixture.ts`), 'export {};\n');
  commit(`tests/acceptance/${spec}`);
  writeResult(validator, {
    verdict: 'VALIDATED',
    criteria: Array.from({ length: 8 }, (_, i) => ({
      id: `AC${i + 1}`,
      status: 'pass',
      duration_ms: 1,
    })),
  });
  submit();
  writeResult(next(), { verdict: 'APPROVED', findings: [], pr });
  submit();
}

const mergedSha = 'b'.repeat(40);

function fakeTransport(head: string, pr = 7) {
  const open: PullRequest = {
    number: pr,
    headRepository: 'acme/widgets',
    baseRepository: 'acme/widgets',
    headRef: branch,
    baseRef: 'develop',
    headSha: head,
    body: `Closes #${issue}`,
    state: 'open',
    merged: false,
    mergeSha: null,
  };
  let current = open;
  const transport = {
    verifyIdentity: vi.fn(async () => {}),
    branchHead: vi.fn(async () => head),
    push: vi.fn(async () => {}),
    findPullRequests: vi.fn(async () => (current.state === 'open' ? [current] : [])),
    createPullRequest: vi.fn(async () => current),
    pullRequest: vi.fn(async () => current),
    requiredChecks: vi.fn(async () =>
      ['gate', 'commits'].map((name) => ({
        name,
        trusted: true,
        headSha: head,
        conclusion: 'success',
      })),
    ),
    postMergeGate: vi.fn(async () => {}),
    merge: vi.fn(async () => {
      current = { ...open, state: 'closed', merged: true, mergeSha: mergedSha };
    }),
    verifyMerge: vi.fn(async () => true),
  } satisfies DeliveryTransport;
  return {
    transport,
    mergeRemotely: () => {
      current = { ...open, state: 'closed', merged: true, mergeSha: mergedSha };
    },
  };
}

function setupRepo() {
  cwd = mkdtempSync(join(tmpdir(), 'factory-delivery-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ]) {
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  }
  writeFileSync(
    join(cwd, 'factory.yaml'),
    'armed: true\ngithub:\n  owner: acme\n  repo: widgets\n  appId: 42\n',
  );
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { 'gate:fast': 'true', 'gate:full': 'true' } }),
  );
  git('init', '-q', '-b', branch);
  git('remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  commit('.');
}

// The awaiting_merge fixture takes many CLI spawns, so it is built once and copied per case.
let template = '';

beforeAll(() => {
  setupRepo();
  template = cwd; // tracked before the build, so a failing build is still cleaned up
  buildAwaitingMerge(7);
}, 60_000);

afterAll(() => {
  if (template) rmSync(template, { recursive: true, force: true });
});

function toAwaitingMerge() {
  cwd = mkdtempSync(join(tmpdir(), 'factory-delivery-'));
  cpSync(template, cwd, { recursive: true });
}

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

describe('delivery CLI refusals', () => {
  it('exits 2 with usage on invalid arguments', () => {
    setupRepo();
    for (const args of [['publish'], ['merge', 'bad'], ['publish', 'SPEC-009', 'extra']]) {
      const result = factory(args, { GITHUB_APP_TOKEN: launcherValue });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('usage: factory');
      expect(result.stderr + result.stdout).not.toContain(launcherValue);
    }
  });

  it('exits 1 when the factory is disarmed', () => {
    setupRepo();
    writeFileSync(join(cwd, 'factory.yaml'), 'armed: false\n');
    const result = factory(['publish', spec], { GITHUB_APP_TOKEN: launcherValue });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('disarmed');
    expect(result.stderr + result.stdout).not.toContain(launcherValue);
  });

  it('exits 1 when origin differs from the configured repository', () => {
    setupRepo();
    git('remote', 'set-url', 'origin', 'https://github.com/evil/widgets.git');
    const result = factory(['merge', spec], { GITHUB_APP_TOKEN: launcherValue });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Origin differs');
    expect(result.stderr + result.stdout).not.toContain(launcherValue);
  });

  it('exits 1 when the GitHub configuration is missing', () => {
    setupRepo();
    writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
    const result = factory(['publish', spec]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('github.owner');
  });

  it('exits 1 without a token before any remote call', () => {
    toAwaitingMerge();
    for (const command of ['publish', 'merge']) {
      const result = factory([command, spec]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('GITHUB_APP_TOKEN');
    }
  });

  it('never prints a malformed token', () => {
    toAwaitingMerge();
    const bad = factory(['publish', spec], { GITHUB_APP_TOKEN: `${launcherValue} x` });
    expect(bad.status).toBe(1);
    expect(bad.stderr + bad.stdout).not.toContain(launcherValue);
  });
});

describe('merge ledger recording', () => {
  it('binds the reviewer pr to awaiting_merge', () => {
    toAwaitingMerge();
    expect(verifyHistory(cwd, spec).events.at(-1)).toMatchObject({
      to: 'awaiting_merge',
      verdict: 'APPROVED',
      pr: 7,
    });
  });

  it('records merged with pr and merge_sha only after remote verification', async () => {
    toAwaitingMerge();
    const head = git('rev-parse', 'HEAD');
    const { transport } = fakeTransport(head);
    transport.verifyMerge.mockImplementationOnce(async () => {
      expect(verifyHistory(cwd, spec).events.at(-1)?.to).toBe('awaiting_merge');
      return true;
    });
    const result = await deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok');
    expect(result).toEqual({
      data: { spec, pr: 7, sha: head, mergeSha: mergedSha },
      exitCode: 0,
    });
    expect(verifyHistory(cwd, spec).events.at(-1)).toMatchObject({
      to: 'merged',
      pr: 7,
      sha: head,
      merge_sha: mergedSha,
    });
    expect(transport.postMergeGate).toHaveBeenCalledExactlyOnceWith(head);
    expect(transport.merge).toHaveBeenCalledExactlyOnceWith(7, head);
  });

  it('closes the spec issue after the merge is recorded', async () => {
    toAwaitingMerge();
    const { transport } = fakeTransport(git('rev-parse', 'HEAD'));
    const closeIssue = vi.fn(async () => {
      expect(verifyHistory(cwd, spec).events.at(-1)?.to).toBe('merged');
      return true;
    });
    const result = await deliveryCommand(
      cwd,
      schemas,
      'merge',
      [spec],
      { ...transport, closeIssue },
      'tok',
    );
    expect(result.exitCode).toBe(0);
    expect(closeIssue).toHaveBeenCalledExactlyOnceWith(issue);
  });

  it('reports a still open issue without undoing the recorded merge', async () => {
    toAwaitingMerge();
    const { transport } = fakeTransport(git('rev-parse', 'HEAD'));
    for (const closeIssue of [
      vi.fn(async () => false),
      vi.fn(async () => {
        throw new Error('boom');
      }),
    ]) {
      await expect(
        deliveryCommand(cwd, schemas, 'merge', [spec], { ...transport, closeIssue }, 'tok'),
      ).rejects.toThrow(new RegExp(`Merged, but issue #${issue} is still open(: boom)?$`));
      expect(verifyHistory(cwd, spec).events.at(-1)?.to).toBe('merged');
    }
  });

  it('does not record merged when verification fails', async () => {
    toAwaitingMerge();
    const { transport } = fakeTransport(git('rev-parse', 'HEAD'));
    transport.verifyMerge.mockResolvedValue(false);
    await expect(deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok')).rejects.toThrow(
      /verify/,
    );
    expect(verifyHistory(cwd, spec).events.at(-1)?.to).toBe('awaiting_merge');
  });

  it('reconciles an already merged remote without merging again', async () => {
    toAwaitingMerge();
    const { transport, mergeRemotely } = fakeTransport(git('rev-parse', 'HEAD'));
    mergeRemotely();
    const result = await deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok');
    expect(result.exitCode).toBe(0);
    expect(transport.merge).not.toHaveBeenCalled();
    expect(transport.postMergeGate).not.toHaveBeenCalled();
    expect(verifyHistory(cwd, spec).events.at(-1)).toMatchObject({
      to: 'merged',
      merge_sha: mergedSha,
    });
    const again = await deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok');
    expect(again.data).toMatchObject({ mergeSha: mergedSha });
    expect(verifyHistory(cwd, spec).events.filter((e) => e.to === 'merged')).toHaveLength(1);
  });

  it('refuses a recorded merge that the remote disagrees with', async () => {
    toAwaitingMerge();
    const { transport, mergeRemotely } = fakeTransport(git('rev-parse', 'HEAD'));
    mergeRemotely();
    await deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok');
    const other = fakeTransport(git('rev-parse', 'HEAD'));
    await expect(
      deliveryCommand(cwd, schemas, 'merge', [spec], other.transport, 'tok'),
    ).rejects.toThrow(/disagrees/);
    expect(other.transport.merge).not.toHaveBeenCalled();
  });

  it('refuses a changed head without posting the gate or merging', async () => {
    toAwaitingMerge();
    const { transport } = fakeTransport('c'.repeat(40));
    await expect(
      deliveryCommand(cwd, schemas, 'merge', [spec], transport, 'tok'),
    ).rejects.toThrow();
    expect(transport.postMergeGate).not.toHaveBeenCalled();
    expect(transport.merge).not.toHaveBeenCalled();
    expect(verifyHistory(cwd, spec).events.at(-1)?.to).toBe('awaiting_merge');
  });

  it('publishes through the injected transport and reports the pull request', async () => {
    toAwaitingMerge();
    const head = git('rev-parse', 'HEAD');
    const { transport } = fakeTransport(head);
    const result = await deliveryCommand(cwd, schemas, 'publish', [spec], transport, 'tok');
    expect(result).toEqual({ data: { spec, pr: 7, sha: head }, exitCode: 0 });
    expect(transport.push).not.toHaveBeenCalled();
  });

  it('evidenceProblem rejects merged events without matching pr and merge_sha', () => {
    toAwaitingMerge();
    const events = verifyHistory(cwd, spec).events;
    const last = events.at(-1);
    const validated = events.findLast((event) => event.gate === 'gate:full');
    expect(last && validated).toBeTruthy();
    if (!last) return;
    const base = { ...last, from: 'awaiting_merge', to: 'merged', pr: 7, merge_sha: mergedSha };
    const check = (event: typeof base) =>
      evidenceProblem(event as never, events, {} as never, () => true);
    expect(check(base)).toBeUndefined();
    expect(check({ ...base, pr: 8 })).toMatch(/merge evidence/);
    const { merge_sha: _drop, ...noSha } = base;
    expect(check(noSha as never)).toMatch(/merge evidence/);
  });
});
