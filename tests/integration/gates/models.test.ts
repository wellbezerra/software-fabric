import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { runIn } from './helpers.ts';

const repoModels = readFileSync(new URL('../../../models.yaml', import.meta.url), 'utf8');

it('gate:fast fails when the validator shares the implementer model', () => {
  const bad = repoModels.replace(
    /(validator:\n {6}model: )claude-haiku-5-5/,
    '$1claude-sonnet-5-5',
  );
  const failed = runIn({ 'models.yaml': bad });
  expect(failed.code).not.toBe(0);
  expect(failed.output).toContain('rail claude role validator');
});

it('gate:fast passes when the validator uses a different model', () => {
  expect(runIn({}).code).toBe(0);
});
