import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  exitOf,
  fakeLaunchers,
  fakeTransport,
  repo,
  SPEC,
} from './support.ts';

describe('SPEC-018 AC4: rails and tools', () => {
  afterEach(cleanup);

  it('AC4: each session uses the tool of its rail, with the models.yaml model of that rail', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(
      fx,
      [
        SPEC,
        '--rail',
        'implementer=openai',
        '--rail',
        'validator=openai',
        '--rail',
        'pr-reviewer=claude',
      ],
      { launcher, transport: fakeTransport() },
    );

    expect(exitOf(result)).toBe(0);
    const byRole = Object.fromEntries(calls.map((c) => [c.role, c.spec]));
    expect(byRole.implementer?.command).toBe('codex');
    expect(byRole.validator?.command).toBe('codex');
    expect(byRole['pr-reviewer']?.command).toBe('claude');
    expect(byRole.implementer?.args).toContain('gpt-6.2-sol');
    expect(byRole.validator?.args).toContain('gpt-6-luna');
    expect(byRole['pr-reviewer']?.args).toContain('claude-haiku-5-5');
  }, 10_000);

  it('AC4: with models.yaml defaults the implementer and validator sessions use the claude tool', async () => {
    const fx = await approvedFixture();
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(0);
    const implementer = calls.find((c) => c.role === 'implementer');
    expect(implementer?.spec.command).toBe('claude');
    expect(implementer?.spec.args).toContain('claude-sonnet-5-5');
    expect(calls.find((c) => c.role === 'validator')?.spec.args).toContain('claude-haiku-5-5');
  }, 10_000);

  it('AC4: a validator whose model equals the implementer model refuses before its session', async () => {
    const base = await readFile(join(repo, 'models.yaml'), 'utf8');
    // The claude validator takes the implementer's model (claude-sonnet-5-5).
    const sameModel = base.replace(
      /validator:\n {6}model: claude-haiku-5-5/,
      'validator:\n      model: claude-sonnet-5-5',
    );
    expect(sameModel).not.toBe(base);
    const fx = await approvedFixture({ models: sameModel });
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(1);
    expect(calls.some((c) => c.role === 'validator')).toBe(false);
    expect(calls.some((c) => c.role === 'implementer')).toBe(true);
    expect(result.stderr.length).toBeGreaterThan(0);
  }, 10_000);

  it('AC4: a pr-reviewer whose model equals the implementer model refuses before its session', async () => {
    const base = await readFile(join(repo, 'models.yaml'), 'utf8');
    const sameModel = base.replace(
      /pr-reviewer:\n {6}model: claude-haiku-5-5/,
      'pr-reviewer:\n      model: claude-sonnet-5-5',
    );
    expect(sameModel).not.toBe(base);
    const fx = await approvedFixture({ models: sameModel });
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: fakeTransport() });

    expect(exitOf(result)).toBe(1);
    expect(calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
  }, 10_000);
});
