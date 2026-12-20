import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedAssignment,
  attempt,
  cleanup as cleanupClaude,
  cli as cliClaude,
  fakeLauncher,
  SPEC as SPEC_014,
} from '../SPEC-014/support.ts';
import {
  armedPacket,
  cleanup as cleanupCodex,
  cli as cliCodex,
  fakeCodex,
  runWith,
} from '../SPEC-016/support.ts';
import { cleanup, diagnosticLines } from './support.ts';

const CODEX_ARGS = ['implementer', 'SPEC-016', '--tool', 'codex'];

describe('SPEC-017 AC6: missing or invalid role skill', () => {
  afterEach(async () => {
    await cleanupClaude();
    await cleanupCodex();
    await cleanup();
  });

  it('AC6: a missing implementer skill refuses the Claude run before any session', async () => {
    const { fx, packet } = await armedAssignment();
    await rm(join(fx.dir, 'skills/implementer/SKILL.md'));
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC_014, '--tool', 'claude'], launcher);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
    expect(outcome.diagnostic).toContain('implementer');
    const outside = await cliClaude(fx, ['run', 'implementer', SPEC_014, '--tool', 'claude']);
    expect(outside.code).toBe(1);
    expect(outside.stderr).toContain('implementer');
  }, 10_000);

  it('AC6: an invalid implementer skill refuses the Claude run before any session', async () => {
    const { fx, packet } = await armedAssignment();
    await writeFile(join(fx.dir, 'skills/implementer/SKILL.md'), '---\nname: implementer\n---\n');
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC_014, '--tool', 'claude'], launcher);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
    expect(outcome.diagnostic).toContain('implementer');
  }, 10_000);

  it('AC6: a missing implementer skill refuses the Codex run before any session', async () => {
    const { fx, packet } = await armedPacket('openai');
    await rm(join(fx.dir, 'skills/implementer/SKILL.md'));
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await runWith(fx, CODEX_ARGS, launcher).then(
      (o) => ({ refused: false, exitCode: o.exitCode, diagnostic: o.diagnostic ?? '' }),
      (error: Error) => ({ refused: true, exitCode: undefined, diagnostic: error.message }),
    );
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
    expect(outcome.diagnostic).toContain('implementer');
    const outside = await cliCodex(fx, ['run', ...CODEX_ARGS]);
    expect(outside.code).toBe(1);
    expect(outside.stderr).toContain('implementer');
    expect(diagnosticLines(outside.stderr).length).toBeGreaterThan(0);
  }, 10_000);
});
