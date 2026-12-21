import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  createWorktree,
  drive,
  FACTORY_MODELS,
  type Fixture,
  factoryModelsPaths,
  fakeLaunchers,
  git,
  ledgers,
  modelsGet,
  modelsYaml,
  openFixture,
  packets,
  recordingTransport,
  runRecords,
  SPEC,
} from './support.ts';

/** The factory checkout loses a valid models.yaml after the spec worktree was cut with one. */
const variants: Array<{ name: string; breakIt: (fx: Fixture) => Promise<void> }> = [
  {
    name: 'missing',
    breakIt: async (fx) => {
      await git(fx.dir, 'rm', '-q', 'models.yaml');
      await git(fx.dir, 'commit', '-qm', 'chore: drop factory models');
    },
  },
  {
    name: 'invalid',
    breakIt: async (fx) => {
      await writeFile(join(fx.dir, 'models.yaml'), 'schema: models.v1\nrails: not-a-map\n');
      await git(fx.dir, 'add', 'models.yaml');
      await git(fx.dir, 'commit', '-qm', 'chore: break factory models');
    },
  },
];

describe('SPEC-046 AC6: a missing factory models file refuses', () => {
  afterAll(cleanup);

  for (const variant of variants) {
    describe(`factory models.yaml ${variant.name}`, () => {
      let fx: Fixture;
      let wt: string;
      let before: [Buffer, Buffer];
      let result: Awaited<ReturnType<typeof drive>>;
      let calls: ReturnType<typeof fakeLaunchers>['calls'];

      beforeAll(async () => {
        fx = await openFixture({ models: modelsYaml(FACTORY_MODELS) });
        wt = await createWorktree(fx);
        await variant.breakIt(fx);
        before = await ledgers(fx);
        const launcher = fakeLaunchers(fx);
        calls = launcher.calls;
        result = await drive(fx, [SPEC], {
          launcher: launcher.launcher,
          transport: recordingTransport(),
        });
      }, 60_000);

      it('AC6: the spec worktree still has a valid models.yaml (precondition)', async () => {
        expect(await modelsGet(fx, wt, 'implementer')).toBe(FACTORY_MODELS.implementer);
      });

      it('AC6: drive exits 1 naming the factory models.yaml path', async () => {
        expect(result.exitCode).toBe(1);
        const text = `${result.stderr}\n${result.error ?? ''}`;
        const paths = await factoryModelsPaths(fx);
        expect(
          paths.some((path) => text.includes(path)),
          text,
        ).toBe(true);
      });

      it('AC6: no session, packet, run record or ledger event is written', async () => {
        expect(calls).toEqual([]);
        expect(await packets(fx)).toEqual([]);
        expect(await runRecords(fx)).toEqual([]);
        expect(await ledgers(fx)).toEqual(before);
      });
    });
  }
});
