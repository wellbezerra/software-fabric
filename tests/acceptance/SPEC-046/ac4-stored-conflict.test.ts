import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  cliAt,
  commitFactoryModels,
  createWorktree,
  drive,
  FACTORY_MODELS,
  type Fixture,
  fakeLaunchers,
  git,
  ledgers,
  modelsYaml,
  openFixture,
  type Packet,
  packets,
  readyBody,
  recordingTransport,
  runRecords,
  SPEC,
  WORKTREE_MODELS,
  writeResult,
} from './support.ts';

/**
 * A stored implementer packet at the spec worktree tip, issued by `next` run directly in the
 * worktree, so it carries the worktree's implementer model; then develop moves ahead with the
 * factory models. With `withResult`, a saved result for that packet waits for `submit`.
 */
async function storedConflict(withResult: boolean) {
  const fx = await openFixture({ models: modelsYaml(WORKTREE_MODELS) });
  const wt = await createWorktree(fx);
  const issued = await cliAt(wt, fx.env, ['next', SPEC]);
  expect(issued.code, issued.stderr).toBe(0);
  const packet = JSON.parse(issued.stdout) as Packet;
  expect(packet.model).toBe(WORKTREE_MODELS.implementer);
  expect(packet.base_sha).toBe(await git(wt, 'rev-parse', 'HEAD'));
  if (withResult) await writeResult(wt, packet, readyBody);
  await commitFactoryModels(fx, modelsYaml(FACTORY_MODELS));
  return { fx, wt };
}

const cases = [
  { name: 'run (stored packet, no saved result)', withResult: false },
  { name: 'submit (stored packet with a saved result)', withResult: true },
];

describe('SPEC-046 AC4: run and submit check against the factory checkout', () => {
  afterAll(cleanup);

  for (const item of cases) {
    describe(item.name, () => {
      let fx: Fixture;
      let before: [Buffer, Buffer];
      let packetsBefore: string[];
      let recordsBefore: string[];
      let headBefore: string;
      let wt: string;
      let result: Awaited<ReturnType<typeof drive>>;
      let calls: ReturnType<typeof fakeLaunchers>['calls'];

      beforeAll(async () => {
        ({ fx, wt } = await storedConflict(item.withResult));
        before = await ledgers(fx);
        packetsBefore = (await packets(fx)).map((file) => file.text);
        recordsBefore = (await runRecords(fx)).map((file) => file.path);
        headBefore = await git(wt, 'rev-parse', 'HEAD');
        const launcher = fakeLaunchers(fx);
        calls = launcher.calls;
        result = await drive(fx, [SPEC], {
          launcher: launcher.launcher,
          transport: recordingTransport(),
        });
      }, 60_000);

      it('AC4: drive refuses with exit 1 and "conflicting stored assignment"', () => {
        expect(result.exitCode).toBe(1);
        expect(`${result.stderr}\n${result.error ?? ''}`).toMatch(/conflicting stored assignment/i);
      });

      it('AC4: no session is launched', () => {
        expect(calls).toEqual([]);
      });

      it('AC4: nothing is written: ledgers, packets, run records and the tip are unchanged', async () => {
        expect(await ledgers(fx)).toEqual(before);
        expect((await packets(fx)).map((file) => file.text)).toEqual(packetsBefore);
        expect((await runRecords(fx)).map((file) => file.path)).toEqual(recordsBefore);
        expect(await git(wt, 'rev-parse', 'HEAD')).toBe(headBefore);
      });
    });
  }
});
