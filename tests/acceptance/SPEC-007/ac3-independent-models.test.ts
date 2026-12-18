import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  expectLineNaming,
  expectRealOutput,
  type RunResult,
  readModels,
  removeDir,
  runFactory,
  withRoleFallbacks,
  withRoleField,
  writeModelsCopy,
} from './support.ts';

describe('AC3: the validator or a reviewer cannot share the implementer model', () => {
  let dir = '';

  beforeAll(() => {
    dir = createDir('spec007-ac3-');
  });

  afterAll(() => {
    removeDir(dir);
  });

  function checkCopy(name: string, text: string): RunResult {
    return runFactory(['models', 'check', '--file', writeModelsCopy(dir, name, text)]);
  }

  it('refuses a claude validator set to the claude implementer model, naming rail and role', () => {
    const text = withRoleField(readModels(), 'claude', 'validator', 'model', 'claude-sonnet-5-5');
    const run = checkCopy('claude-validator-is-implementer.yaml', text);
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expectLineNaming(run.output, ['claude', 'validator']);
  }, 10000);

  it('refuses an openai pr-reviewer whose fallback is the openai implementer model, naming rail and role', () => {
    const text = withRoleFallbacks(readModels(), 'openai', 'pr-reviewer', ['gpt-6.2-sol']);
    const run = checkCopy('openai-pr-reviewer-fallback-is-implementer.yaml', text);
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expectLineNaming(run.output, ['openai', 'pr-reviewer']);
  }, 10000);
});
