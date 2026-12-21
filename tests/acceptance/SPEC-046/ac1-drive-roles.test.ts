import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  commitFactoryModels,
  createWorktree,
  drive,
  FACTORY_MODELS,
  type Fixture,
  fakeLaunchers,
  modelsYaml,
  openFixture,
  packets,
  recordingTransport,
  runRecords,
  SPEC,
  WORKTREE_MODELS,
  worktreeOf,
} from './support.ts';

const EXPECTED: Record<string, string> = {
  implementer: FACTORY_MODELS.implementer,
  validator: FACTORY_MODELS.validator,
  'pr-reviewer': FACTORY_MODELS.prReviewer,
};
const WORKTREE_ONLY = Object.values(WORKTREE_MODELS);

describe('SPEC-046 AC1: drive takes every role model from the factory checkout', () => {
  let fx: Fixture;
  let result: Awaited<ReturnType<typeof drive>>;
  let calls: ReturnType<typeof fakeLaunchers>['calls'];

  beforeAll(async () => {
    // The spec branch is cut while models.yaml names the worktree models; develop then moves
    // ahead with the factory models. Drive runs in the factory checkout.
    fx = await openFixture({ models: modelsYaml(WORKTREE_MODELS) });
    await createWorktree(fx);
    await commitFactoryModels(fx, modelsYaml(FACTORY_MODELS));
    const committed = await readFile(join(worktreeOf(fx), 'models.yaml'), 'utf8');
    expect(committed).toContain(WORKTREE_MODELS.implementer);

    const launcher = fakeLaunchers(fx);
    calls = launcher.calls;
    result = await drive(fx, [SPEC], {
      launcher: launcher.launcher,
      transport: recordingTransport(),
    });
  }, 60_000);

  afterAll(cleanup);

  it('AC1: drive reaches merged through implementer, validator and pr-reviewer', () => {
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls.map((call) => call.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);
    expect(result.steps.at(-1)?.state_after).toBe('merged');
  });

  it('AC1: every session was launched on the factory checkout model of its role', () => {
    for (const call of calls) {
      expect(call.rail).toBe('claude');
      expect(call.model).toBe(EXPECTED[call.role]);
    }
  });

  it('AC1: every packet names the factory model of its role and no worktree-only model', async () => {
    const found = await packets(fx);
    const roles = new Set(found.map((file) => file.json.role));
    for (const role of Object.keys(EXPECTED)) expect(roles.has(role)).toBe(true);
    for (const file of found) {
      expect(file.json.model, file.path).toBe(EXPECTED[String(file.json.role)]);
      for (const model of WORKTREE_ONLY) expect(file.text, file.path).not.toContain(model);
    }
  });

  it('AC1: every run record names no worktree-only model, and any model it names is the factory one', async () => {
    const found = await runRecords(fx);
    expect(found.length).toBeGreaterThanOrEqual(3);
    const factory = Object.values(EXPECTED);
    for (const file of found) {
      for (const model of WORKTREE_ONLY) expect(file.text, file.path).not.toContain(model);
      if ('model' in file.json) expect(factory, file.path).toContain(file.json.model);
    }
    const named = found.filter((file) => 'model' in file.json).map((file) => file.json.model);
    expect(new Set(named)).toEqual(new Set(named.length === 0 ? [] : factory));
  });
});
