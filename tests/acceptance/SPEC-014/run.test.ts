import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  armedAssignment,
  attempt,
  cleanup,
  cli,
  DRAFT,
  fakeLauncher,
  fixture,
  git,
  HOUR_MS,
  mainState,
  SPEC,
  settingsOf,
} from './support.ts';

describe('SPEC-014 run: binding, worktree and permissions', () => {
  afterEach(cleanup);

  it('AC1: starts exactly one Claude Code session with the packet model for an armed approved spec', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('claude');
    expect((calls[0]?.args ?? [])[(calls[0]?.args ?? []).indexOf('--model') + 1]).toBe(
      packet.model,
    );
    expect(calls[0]?.timeoutMs).toBe(HOUR_MS);
  }, 10_000);

  it('AC1: refuses a missing packet before any session', async () => {
    const fx = await fixture();
    await approve(fx);
    const { calls, launcher } = fakeLauncher(fx, {
      spec: SPEC,
      role: 'implementer',
      model: '',
      base_sha: '',
      result_path: '',
      writes: [],
      reads: [],
    });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
    expect((await cli(fx, ['run', 'implementer', SPEC, '--tool', 'claude'])).code).toBe(1);
  }, 10_000);

  it('AC1: refuses a role mismatch before any session', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['validator', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
    expect((await cli(fx, ['run', 'validator', SPEC, '--tool', 'claude'])).code).toBe(1);
  }, 10_000);

  it('AC1: refuses a disarmed factory before any session', async () => {
    const { fx, packet } = await armedAssignment();
    await writeFile(join(fx.dir, 'factory.yaml'), 'armed: false\n');
    await git(fx.dir, 'commit', '-qam', 'chore: disarm fixture');
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
    expect((await cli(fx, ['run', 'implementer', SPEC, '--tool', 'claude'])).code).toBe(1);
  }, 10_000);

  it('AC1: refuses changed spec bytes before any session', async () => {
    const { fx, packet } = await armedAssignment();
    await writeFile(join(fx.dir, DRAFT), `${await readFile(join(fx.dir, DRAFT), 'utf8')}\n`);
    await git(fx.dir, 'commit', '-qam', 'docs(SPEC-014): change scope bytes');
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
  }, 10_000);

  it('AC2: runs in a new worktree at base_sha and leaves the main checkout unchanged', async () => {
    const { fx, packet } = await armedAssignment();
    const before = await mainState(fx);
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    const worktree = join(fx.dir, '.factory/worktrees', SPEC);
    expect(calls[0]?.cwd).toBe(worktree);
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(packet.base_sha);
    expect(await mainState(fx)).toEqual(before);
  }, 10_000);

  it('AC2: reuses a clean worktree whose HEAD descends from base_sha', async () => {
    const { fx, packet } = await armedAssignment();
    const worktree = join(fx.dir, '.factory/worktrees', SPEC);
    await git(fx.dir, 'worktree', 'add', '--detach', worktree, packet.base_sha);
    await writeFile(join(worktree, 'child.txt'), 'descendant\n');
    await git(worktree, 'add', 'child.txt');
    await git(worktree, 'commit', '-qm', 'chore: descendant of base');
    const head = await git(worktree, 'rev-parse', 'HEAD');
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(head);
  }, 10_000);

  it('AC2: moves a clean worktree at an unrelated HEAD to base_sha', async () => {
    const { fx, packet } = await armedAssignment();
    const worktree = join(fx.dir, '.factory/worktrees', SPEC);
    await git(fx.dir, 'worktree', 'add', '--detach', worktree, packet.base_sha);
    await git(worktree, 'checkout', '-q', '--orphan', 'unrelated');
    await git(worktree, 'commit', '-qm', 'chore: unrelated history');
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(packet.base_sha);
  }, 10_000);

  it('AC2: refuses a dirty worktree at an unrelated HEAD and leaves it untouched', async () => {
    const { fx, packet } = await armedAssignment();
    const worktree = join(fx.dir, '.factory/worktrees', SPEC);
    await git(fx.dir, 'worktree', 'add', '--detach', worktree, packet.base_sha);
    await git(worktree, 'checkout', '-q', '--orphan', 'unrelated');
    await git(worktree, 'commit', '-qm', 'chore: unrelated history');
    const head = await git(worktree, 'rev-parse', 'HEAD');
    await writeFile(join(worktree, 'dirty.txt'), 'uncommitted\n');
    const before = await mainState(fx);
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
    expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(head);
    expect(await readFile(join(worktree, 'dirty.txt'), 'utf8')).toBe('uncommitted\n');
    expect(await mainState(fx)).toEqual(before);
  }, 10_000);

  it('AC3: generates settings that allow only packet writes and the result path, and a prompt built from the packet', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    const args = calls[0]?.args ?? [];
    const settingsArg = args[args.indexOf('--settings') + 1];
    expect(String(settingsArg)).toMatch(
      /\.factory\/runs\/SPEC-014\/.+-implementer\.settings\.json$/,
    );
    const { path, data } = await settingsOf(fx);
    expect(settingsArg).toBe(path);
    const allow = data.permissions.allow.join('\n');
    for (const glob of packet.writes) expect(allow).toContain(glob);
    expect(allow).toContain(packet.result_path);
    for (const bare of ['Edit', 'Write', '*', '**']) {
      expect(data.permissions.allow).not.toContain(bare);
    }
    const deny = data.permissions.deny.join('\n').toLowerCase();
    for (const needle of ['.env', 'git push', 'curl', 'wget', 'webfetch', 'websearch']) {
      expect(deny).toContain(needle);
    }
    expect(deny).toMatch(/\bgh\b/);
    expect(args).toEqual(
      expect.arrayContaining([
        '--model',
        packet.model,
        '--output-format',
        'json',
        '--permission-mode',
        'dontAsk',
      ]),
    );
    const prompt = String(args[args.indexOf('-p') + 1]);
    expect(prompt).toContain('implementer');
    expect(prompt).toContain(packet.result_path);
    for (const read of packet.reads) expect(prompt).toContain(read);
    for (const glob of packet.writes) expect(prompt).toContain(glob);
    expect(prompt).not.toContain('Execute the current assignment');
  }, 10_000);
});
