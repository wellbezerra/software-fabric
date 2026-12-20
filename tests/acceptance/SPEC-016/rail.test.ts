import { basename, dirname, isAbsolute } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedPacket,
  attempt,
  cleanup,
  codexStream,
  fakeCodex,
  INGEST_VALUE,
  LAST_USAGE,
  MODEL,
  SPEC,
  valueAfter,
} from './support.ts';

describe('SPEC-016 Codex: rail binding and sandbox arguments', () => {
  afterEach(cleanup);

  it('AC1: starts exactly one codex session only for an openai packet, with its model', async () => {
    const { fx, packet } = await armedPacket('openai');
    expect(packet.model).toBe(MODEL);
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('codex');
    expect(valueAfter(calls[0]?.args ?? [], '-m')).toBe(MODEL);
  }, 10_000);

  it('AC1: refuses --tool codex with a claude packet before any session', async () => {
    const { fx, packet } = await armedPacket('claude');
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
  }, 10_000);

  it('AC1: refuses --tool claude with an openai packet before any session', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
  }, 10_000);

  it('AC2: builds workspace-write, worktree, json, ephemeral, the result directory and the worktree git dirs only', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { calls, launcher } = fakeCodex(fx, packet, { stdout: codexStream([LAST_USAGE]) });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.exitCode).toBe(0);
    const [call] = calls;
    const args = call?.args ?? [];
    expect(args[0]).toBe('exec');
    expect(valueAfter(args, '-m')).toBe(packet.model);
    expect(valueAfter(args, '-s')).toBe('workspace-write');
    expect(valueAfter(args, '-C')).toMatch(/\.factory[/\\]worktrees[/\\]SPEC-016$/);
    expect(call?.cwd).toMatch(/\.factory[/\\]worktrees[/\\]SPEC-016$/);
    expect(args).toContain('--json');
    expect(args).toContain('--ephemeral');
    const addDirs = args.flatMap((arg, index) =>
      arg === '--add-dir' ? [args[index + 1] ?? ''] : [],
    );
    const resultDir = dirname(packet.result_path);
    const resultDirs = addDirs.filter((dir) => dir.endsWith(resultDir));
    expect(resultDirs).toHaveLength(1);
    expect(new Set(addDirs).size).toBe(addDirs.length);
    for (const dir of addDirs.filter((value) => !resultDirs.includes(value))) {
      expect(isAbsolute(dir)).toBe(true);
      expect(basename(dir) === '.git' || /[/\\]\.git[/\\]worktrees[/\\]/.test(dir)).toBe(true);
    }
    expect(args).not.toContain('--settings');
    for (const forbidden of ['--dangerously-bypass-approvals-and-sandbox', '--cloud', '--remote']) {
      expect(args).not.toContain(forbidden);
    }
    expect(args.some((arg) => arg.includes('danger-full-access'))).toBe(false);
    const prompt = args[args.length - 1] ?? '';
    expect(prompt).toContain(packet.result_path);
    expect(args.join(' ')).not.toContain(INGEST_VALUE);
  }, 10_000);
});
