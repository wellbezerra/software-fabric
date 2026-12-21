import { afterAll, describe, expect, it } from 'vitest';
import {
  cleanup,
  cliAt,
  commitFactoryModels,
  createWorktree,
  FACTORY_MODELS,
  modelsGet,
  modelsYaml,
  openFixture,
  type Packet,
  SPEC,
  WORKTREE_MODELS,
} from './support.ts';

const OPENAI_OWN = {
  implementer: 'gpt-own-implementer',
  validator: 'gpt-own-validator',
  prReviewer: 'gpt-own-pr-reviewer',
  large: 'gpt-own-large',
};

describe('SPEC-046 AC5: direct commands keep reading their own checkout', () => {
  afterAll(cleanup);

  const rails: Array<{ name: string; rail?: string; expected: string }> = [
    { name: 'without --rail', expected: FACTORY_MODELS.implementer },
    { name: 'with --rail openai', rail: 'openai', expected: OPENAI_OWN.implementer },
    { name: 'with --rail claude', rail: 'claude', expected: FACTORY_MODELS.implementer },
  ];

  for (const item of rails) {
    it(`AC5: next ${item.name} in a checkout that is factory and spec root names models get implementer of that checkout`, async () => {
      const fx = await openFixture({ models: modelsYaml(FACTORY_MODELS, OPENAI_OWN) });
      const lookup = await modelsGet(fx, fx.dir, 'implementer', item.rail);
      expect(lookup).toBe(item.expected);
      const args = ['next', SPEC, ...(item.rail ? ['--rail', item.rail] : [])];
      const out = await cliAt(fx.dir, fx.env, args);
      expect(out.code, out.stderr).toBe(0);
      const packet = JSON.parse(out.stdout) as Packet;
      expect(packet.model).toBe(lookup);
      expect(packet.rail).toBe(item.rail ?? 'claude');
    }, 10_000);
  }

  it('AC5: next run directly in a spec worktree reads that worktree checkout, not the main one', async () => {
    const fx = await openFixture({ models: modelsYaml(WORKTREE_MODELS) });
    const wt = await createWorktree(fx);
    await commitFactoryModels(fx, modelsYaml(FACTORY_MODELS));
    const lookup = await modelsGet(fx, wt, 'implementer');
    expect(lookup).toBe(WORKTREE_MODELS.implementer);
    const out = await cliAt(wt, fx.env, ['next', SPEC]);
    expect(out.code, out.stderr).toBe(0);
    expect((JSON.parse(out.stdout) as Packet).model).toBe(lookup);
  }, 10_000);
});
