import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  fakeLaunchers,
  MODELS_YAML,
  recordingTransport,
  SPEC,
} from './support.ts';

/** Replaces one role's model in the claude rail of MODELS_YAML. */
function withClaudeModel(role: string, model: string): string {
  const pattern = new RegExp(`(\\n {4}${role}:\\n {6}model: )[^\\n]+`);
  const next = MODELS_YAML.replace(pattern, `$1${model}`);
  if (next === MODELS_YAML) throw new Error(`fixture has no claude ${role} model`);
  return next;
}

describe('SPEC-018 AC4: rails and tools', () => {
  afterEach(cleanup);

  it('AC4: each role uses the tool of its --rail option (implementer and validator on openai)', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(
      fx,
      [SPEC, '--rail', 'implementer=openai', '--rail', 'validator=openai'],
      { launcher, maxSteps: 2 },
    );

    expect(result.error).toBeUndefined();
    expect(result.steps.map((s) => [s.step, s.tool])).toEqual([
      ['implementer', 'codex'],
      ['validator', 'codex'],
    ]);
    expect(calls.map((c) => [c.role, c.rail, c.tool, c.model])).toEqual([
      ['implementer', 'openai', 'codex', 'gpt-6-sol'],
      ['validator', 'openai', 'codex', 'gpt-6-luna'],
    ]);
  }, 10_000);

  it('AC4: with models.yaml defaults the implementer and validator sessions use the claude tool', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, maxSteps: 2 });

    expect(result.error).toBeUndefined();
    expect(result.steps.map((s) => [s.step, s.tool])).toEqual([
      ['implementer', 'claude'],
      ['validator', 'claude'],
    ]);
    expect(calls.map((c) => [c.role, c.model])).toEqual([
      ['implementer', 'claude-sonnet-5-5'],
      ['validator', 'claude-haiku-5-5'],
    ]);
  }, 10_000);

  it('AC4: a validator whose model equals the implementer model refuses and its session never starts', async () => {
    const fx = await approvedFixture({ models: withClaudeModel('validator', 'claude-sonnet-5-5') });
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });

    expect(result.error).toBeUndefined();
    // The models check runs for the rail before any session, so the refusal may come at the
    // first step; the contract only requires that no validator session starts.
    expect(result.exitCode).toBe(1);
    expect(result.steps.at(-1)?.exit_code).toBe(1);
    expect(calls.some((c) => c.role === 'validator')).toBe(false);
    expect(result.stderr).toMatch(/validator/);
  }, 10_000);

  it('AC4: a pr-reviewer whose model equals the implementer model refuses and its session never starts', async () => {
    const fx = await approvedFixture({
      models: withClaudeModel('pr-reviewer', 'claude-sonnet-5-5'),
    });
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });

    expect(result.exitCode).toBe(1);
    expect(result.steps.at(-1)?.exit_code).toBe(1);
    expect(calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
    expect(result.stderr).toMatch(/pr-reviewer/);
  }, 10_000);
});
