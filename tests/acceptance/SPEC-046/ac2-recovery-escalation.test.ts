import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type ClaudeModels,
  cleanup,
  commitFactoryModels,
  commitFiles,
  createWorktree,
  drive,
  events,
  FACTORY_MODELS,
  type Fixture,
  fakeLaunchers,
  implementerReady,
  ledgers,
  modelsYaml,
  nextPacket,
  openFixture,
  type Packet,
  packets,
  recordingTransport,
  rejectedBody,
  SPEC,
  submit,
  WORKTREE_MODELS,
  worktreeOf,
  writeResult,
} from './support.ts';

/** Both checkouts share the implementer, so only the validator and tiers.large differ. */
const SHARED_IMPLEMENTER = 'claude-shared-implementer';
const WORKTREE: ClaudeModels = { ...WORKTREE_MODELS, implementer: SHARED_IMPLEMENTER };
const FACTORY: ClaudeModels = { ...FACTORY_MODELS, implementer: SHARED_IMPLEMENTER };

/**
 * A spec blocked by a test failure: implementer on the claude rail, round one validated on the
 * openai rail (so its model is independent of both checkouts' claude validators) and REJECTED.
 * Then the spec worktree is cut and develop moves ahead with `factory` models.
 */
async function blockedFixture(factory: ClaudeModels): Promise<Fixture> {
  const fx = await openFixture({ models: modelsYaml(WORKTREE) });
  await implementerReady(fx);
  const issued = await nextPacket(fx, ['--rail', 'openai']);
  expect(issued.code, issued.stderr).toBe(0);
  await commitFiles(
    fx.dir,
    { [`tests/acceptance/${SPEC}/round-one.test.ts`]: '// round one\n' },
    `test(${SPEC}): round one acceptance`,
  );
  await writeResult(fx.dir, issued.packet as Packet, await rejectedBody(fx.dir));
  const submitted = await submit(fx, ['--failure', 'test']);
  expect(submitted.code, submitted.stderr).toBe(1);
  expect((await events(fx.dir)).at(-1)).toMatchObject({ from: 'validating', to: 'blocked' });
  await createWorktree(fx);
  await commitFactoryModels(fx, modelsYaml(factory));
  return fx;
}

async function recoveryPacket(fx: Fixture) {
  const found = await packets(fx);
  const recovery = found.filter(
    (file) => file.json.role === 'validator' && file.json.recover === 'test',
  );
  expect(recovery.length).toBe(1);
  return recovery[0]?.json as unknown as Packet & { escalated?: boolean };
}

describe('SPEC-046 AC2: recovery and escalation follow the factory checkout', () => {
  afterAll(cleanup);

  describe('drive --recover test', () => {
    let fx: Fixture;
    let result: Awaited<ReturnType<typeof drive>>;
    let calls: ReturnType<typeof fakeLaunchers>['calls'];
    beforeAll(async () => {
      fx = await blockedFixture(FACTORY);
      const launcher = fakeLaunchers(fx);
      calls = launcher.calls;
      result = await drive(fx, [SPEC, '--recover', 'test'], {
        launcher: launcher.launcher,
        transport: recordingTransport(),
      });
    }, 60_000);

    it('AC2: the recovery validator runs on the factory validator model, not escalated', async () => {
      expect(result.error, result.stderr).toBeUndefined();
      expect(result.exitCode, result.stderr).toBe(0);
      expect(calls[0]).toMatchObject({ role: 'validator', model: FACTORY.validator });
      const packet = await recoveryPacket(fx);
      expect(packet.model).toBe(FACTORY.validator);
      expect(packet.escalated ?? false).toBe(false);
    });

    it('AC2: later steps also use factory models and no worktree-only model appears', async () => {
      expect(calls.map((call) => call.role)).toEqual(['validator', 'pr-reviewer']);
      expect(calls[1]?.model).toBe(FACTORY.prReviewer);
      for (const file of await packets(fx)) {
        expect(file.text).not.toContain(WORKTREE.validator);
        expect(file.text).not.toContain(WORKTREE.prReviewer);
        expect(file.text).not.toContain(WORKTREE.large);
      }
    });
  });

  describe('drive --recover test --escalate', () => {
    let fx: Fixture;
    let result: Awaited<ReturnType<typeof drive>>;
    let calls: ReturnType<typeof fakeLaunchers>['calls'];
    beforeAll(async () => {
      fx = await blockedFixture(FACTORY);
      const launcher = fakeLaunchers(fx);
      calls = launcher.calls;
      result = await drive(fx, [SPEC, '--recover', 'test', '--escalate'], {
        launcher: launcher.launcher,
        transport: recordingTransport(),
      });
    }, 60_000);

    it('AC2: the escalated recovery validator runs on the factory tiers.large model', async () => {
      expect(result.error, result.stderr).toBeUndefined();
      expect(result.exitCode, result.stderr).toBe(0);
      expect(calls[0]).toMatchObject({ role: 'validator', model: FACTORY.large });
      const packet = await recoveryPacket(fx);
      expect(packet.model).toBe(FACTORY.large);
      expect(packet.escalated).toBe(true);
      expect(calls[1]).toMatchObject({ role: 'pr-reviewer', model: FACTORY.prReviewer });
    });
  });

  // The factory model conflicts with the recorded implementer; the worktree model would not.
  const conflicts: Array<{ name: string; args: string[]; factory: ClaudeModels }> = [
    {
      name: '--recover test with the factory validator on the implementer model',
      args: ['--recover', 'test'],
      factory: { ...FACTORY, validator: SHARED_IMPLEMENTER },
    },
    {
      name: '--recover test --escalate with the factory tiers.large on the implementer model',
      args: ['--recover', 'test', '--escalate'],
      factory: { ...FACTORY, large: SHARED_IMPLEMENTER },
    },
  ];

  for (const conflict of conflicts) {
    describe(conflict.name, () => {
      let fx: Fixture;
      let before: [Buffer, Buffer];
      let packetsBefore: string[];
      let result: Awaited<ReturnType<typeof drive>>;
      let calls: ReturnType<typeof fakeLaunchers>['calls'];
      beforeAll(async () => {
        fx = await blockedFixture(conflict.factory);
        before = await ledgers(fx);
        packetsBefore = (await packets(fx)).map((file) => file.path);
        const launcher = fakeLaunchers(fx);
        calls = launcher.calls;
        result = await drive(fx, [SPEC, ...conflict.args], {
          launcher: launcher.launcher,
          transport: recordingTransport(),
        });
      }, 60_000);

      it('AC2: the independence conflict is refused with exit 1 naming the conflicting model', () => {
        expect(result.exitCode).toBe(1);
        expect(`${result.stderr}\n${result.error ?? ''}`).toContain(SHARED_IMPLEMENTER);
        expect(calls).toEqual([]);
      });

      it('AC2: the refusal writes nothing: both ledgers and the packet set are unchanged', async () => {
        expect(await ledgers(fx)).toEqual(before);
        expect((await packets(fx)).map((file) => file.path)).toEqual(packetsBefore);
        expect((await events(worktreeOf(fx))).at(-1)).toMatchObject({ to: 'blocked' });
      });
    });
  }
});
