import { afterEach, describe, expect, it } from 'vitest';
import {
  armedAssignment,
  attempt,
  cleanup as cleanupClaude,
  fakeLauncher,
  SPEC as SPEC_014,
} from '../SPEC-014/support.ts';
import { armedPacket, cleanup as cleanupCodex, fakeCodex, runWith } from '../SPEC-016/support.ts';
import { ROLES, readSkillBody } from './support.ts';

const CODEX_ARGS = ['implementer', 'SPEC-016', '--tool', 'codex'];

/** The prompt must hold the packet role's skill body before the packet data, and no other role's. */
async function expectSkillPrompt(prompt: string, role: string, resultPath: string): Promise<void> {
  const { body, block } = await readSkillBody(role);
  expect(prompt).toContain(body);
  const at = prompt.indexOf(resultPath);
  expect(at, 'packet data names the result path').toBeGreaterThan(-1);
  expect(prompt.indexOf(body)).toBeLessThan(at);
  expect(prompt).not.toContain(block);
  for (const other of ROLES.filter((r) => r !== role)) {
    const { body: otherBody } = await readSkillBody(other);
    expect(prompt, `no ${other} skill in the ${role} prompt`).not.toContain(otherBody);
  }
}

describe('SPEC-017 AC4: prompt composition', () => {
  afterEach(async () => {
    await cleanupClaude();
    await cleanupCodex();
  });

  it('AC4: the Claude Code prompt holds the implementer skill before the packet data only', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC_014, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    const args = calls[0]?.args ?? [];
    const prompt = String(args[args.indexOf('-p') + 1]);
    await expectSkillPrompt(prompt, 'implementer', packet.result_path);
  }, 10_000);

  it('AC4: the Codex prompt holds the implementer skill before the packet data only', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await runWith(fx, CODEX_ARGS, launcher);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    const args = calls[0]?.args ?? [];
    const prompt = args[args.length - 1] ?? '';
    await expectSkillPrompt(prompt, 'implementer', packet.result_path);
  }, 10_000);
});
