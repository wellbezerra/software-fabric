import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONFLICT_FILE,
  cleanup,
  conflictingDevelop,
  drive,
  events,
  type Fixture,
  head,
  latestRound,
  openFixture,
  type Session,
  SPEC,
  sessions,
  type Tracker,
  tracked,
  worktreeOf,
} from './support.ts';

/**
 * Two full-gate rounds: round one REJECTED (blocked), round two a test recovery on the openai
 * validator, VALIDATED (reviewing). Then develop conflicts and drive runs the update and the
 * update implementer session.
 */
describe('SPEC-048 AC3: the update session gets a marked packet', () => {
  afterAll(cleanup);

  let fx: Fixture;
  let tracker: Tracker;
  let develop: string;
  let reviewed: string;
  let result: Awaited<ReturnType<typeof drive>>;
  let calls: Session[];

  beforeAll(async () => {
    fx = await openFixture();
    tracker = tracked();
    const first = await drive(fx, [SPEC], {
      launcher: sessions(fx, { verdicts: ['REJECTED'] }).launcher,
      transport: tracker.transport,
    });
    expect(first.exitCode, first.stderr).toBe(1);
    expect((await events(worktreeOf(fx))).at(-1)).toMatchObject({
      from: 'validating',
      to: 'blocked',
    });
    const second = await drive(fx, [SPEC, '--recover', 'test', '--rail', 'validator=openai'], {
      launcher: sessions(fx).launcher,
      transport: tracker.transport,
      maxSteps: 1,
    });
    expect(
      second.steps.map((s) => s.step),
      second.stderr,
    ).toEqual(['validator']);
    expect(second.steps[0]?.state_after).toBe('reviewing');
    const fullRounds = (await events(worktreeOf(fx))).filter((e) => e.gate === 'gate:full');
    expect(fullRounds.map((e) => e.round)).toEqual([1, 2]);

    reviewed = await head(worktreeOf(fx));
    develop = await conflictingDevelop(fx);
    await tracker.setDevelop(develop);
    const launched = sessions(fx);
    calls = launched.calls;
    result = await drive(fx, [SPEC], {
      launcher: launched.launcher,
      transport: tracker.transport,
      maxSteps: 2,
    });
  }, 120_000);

  it('AC3: drive runs the update and then one implementer session, despite two rounds recorded', () => {
    expect(
      result.steps.map((s) => s.step),
      result.stderr,
    ).toEqual(['update', 'implementer']);
    expect(
      result.steps.every((s) => s.exit_code === 0),
      result.stderr,
    ).toBe(true);
    expect(calls.map((call) => call.role)).toEqual(['implementer']);
  });

  it('AC3: the implementer packet carries the update, base_sha the reviewed head and writes the update files', () => {
    const packet = calls[0]?.packet;
    expect(packet).toMatchObject({
      role: 'implementer',
      base_sha: reviewed,
      update: { develop_sha: develop, files: [CONFLICT_FILE] },
    });
    expect(packet?.writes).toEqual([CONFLICT_FILE]);
  });

  it('AC3: the prompt names D, the files and the task (merge, resolve, gate:fast)', () => {
    const text = calls[0]?.text ?? '';
    expect(text).toContain(develop);
    expect(text).toContain(CONFLICT_FILE);
    expect(text).toMatch(/merge/i);
    expect(text).toContain('gate:fast');
  });

  it('AC3: the update session starts and counts no validation round', async () => {
    const ledger = await events(worktreeOf(fx));
    expect(latestRound(ledger)).toBe(2);
    expect(ledger.filter((e) => e.to === 'validating')).toHaveLength(2);
  });
});
