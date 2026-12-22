import { expect, it } from 'vitest';
import { buildPrompt, buildSettings } from '../../../src/run/settings.ts';
import type { Packet } from '../../../src/run/types.ts';

const develop = 'd'.repeat(40);
const packet = (update?: Packet['update']): Packet => ({
  schema: 'packet.v1',
  spec: 'SPEC-048',
  issue: 120,
  role: 'implementer',
  rail: 'claude',
  model: 'model-under-test',
  base_sha: 'a'.repeat(40),
  reads: ['docs/specs/SPEC-048-x.md'],
  writes: update ? update.files : ['src/**'],
  result_path: '.factory/results/SPEC-048/tip.json',
  ...(update ? { update } : {}),
});
const resultFile = '/repo/.factory/results/SPEC-048/tip.json';
const update = { develop_sha: develop, files: ['README.md', 'src/a.ts'] };

it('names the develop SHA, the files and the task in an update prompt only', () => {
  const prompt = buildPrompt(packet(update), resultFile, 'SKILL');
  expect(prompt).toContain('Update:');
  expect(prompt).toContain(develop);
  expect(prompt).toContain('- README.md');
  expect(prompt).toContain('- src/a.ts');
  expect(prompt).not.toContain('git merge --no-ff');
  expect(prompt).toContain('git add');
  expect(prompt).toContain('gate:fast');
  expect(prompt).toContain('chore(SPEC-048): merge develop into the spec branch');
  expect(prompt).toContain('report BLOCKED');
  expect(buildPrompt(packet(), resultFile, 'SKILL')).not.toContain('Update:');
});

it('allows git merge in no packet', () => {
  const allow = (value: Packet) => buildSettings(value, resultFile, null).permissions.allow;
  expect(allow(packet(update)).some((rule) => rule.includes('git merge'))).toBe(false);
  expect(allow(packet()).some((rule) => rule.includes('git merge'))).toBe(false);
});
