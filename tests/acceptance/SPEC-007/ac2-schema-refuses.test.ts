import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDir,
  expectLineNaming,
  expectRealOutput,
  MODELS_FILE,
  type RunResult,
  readModels,
  removeDir,
  runFactory,
  withExtraRail,
  withoutRole,
  withRoleField,
  writeModelsCopy,
} from './support.ts';

describe('AC2: the schema refuses a malformed models file', () => {
  let dir = '';

  beforeAll(() => {
    dir = createDir('spec007-ac2-');
  });

  afterAll(() => {
    removeDir(dir);
  });

  function checkCopy(name: string, text: string): RunResult {
    return runFactory(['models', 'check', '--file', writeModelsCopy(dir, name, text)]);
  }

  it('positive control: the repository file itself passes', () => {
    const run = runFactory(['models', 'check', '--file', MODELS_FILE]);
    expect(run.status).toBe(0);
  }, 10000);

  it('refuses a rail gemini that is missing roles, naming the key gemini', () => {
    const run = checkCopy('gemini-missing-roles.yaml', withExtraRail(readModels(), 'gemini'));
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expectLineNaming(run.output, ['gemini']);
  }, 10000);

  it('refuses the claude rail without a validator, naming the key validator', () => {
    const run = checkCopy(
      'claude-no-validator.yaml',
      withoutRole(readModels(), 'claude', 'validator'),
    );
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expectLineNaming(run.output, ['validator']);
  }, 10000);

  it('refuses effort: max, naming the key effort', () => {
    const text = withRoleField(readModels(), 'claude', 'planner', 'effort', 'max');
    const run = checkCopy('effort-max.yaml', text);
    expect(run.status).toBe(1);
    expectRealOutput(run);
    expectLineNaming(run.output, ['effort']);
  }, 10000);
});
