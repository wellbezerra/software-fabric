import { describe, expect, it } from 'vitest';
import { expectRealOutput, runFactory } from './support.ts';

// Decision #43: the model of each role, per rail.
const DECISION_43: Record<string, Record<string, string>> = {
  claude: {
    planner: 'claude-opus-5-5',
    implementer: 'claude-sonnet-5-5',
    validator: 'claude-opus-5-5',
    reviewer: 'claude-haiku-5-5',
    'pr-reviewer': 'claude-haiku-5-5',
  },
  openai: {
    planner: 'gpt-6.2-astra',
    implementer: 'gpt-6.2-sol',
    validator: 'gpt-6-luna',
    reviewer: 'gpt-6-luna',
    'pr-reviewer': 'gpt-6-luna',
  },
};

describe('AC1: the repository models file holds decision #43', () => {
  it('models check exits 0 with no output', () => {
    const run = runFactory(['models', 'check']);
    expect(run.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
    expect(run.status).toBe(0);
    expect(run.output.trim()).toBe('');
  });

  for (const [rail, roles] of Object.entries(DECISION_43)) {
    for (const [role, model] of Object.entries(roles)) {
      it(`models get ${role} --rail ${rail} prints ${model}`, () => {
        const run = runFactory(['models', 'get', role, '--rail', rail]);
        expect(run.status).toBe(0);
        expect(run.stdout.trim()).toBe(model);
      }, 10000);
    }
  }

  it('models get without --rail prints a decision #43 model for the default rail', () => {
    const run = runFactory(['models', 'get', 'validator']);
    expect(run.status).toBe(0);
    expect([DECISION_43.claude?.validator, DECISION_43.openai?.validator]).toContain(
      run.stdout.trim(),
    );
  }, 10000);

  it('a failing lookup in this file is a real error, not a crash', () => {
    const run = runFactory(['models', 'get', 'maintainer']);
    expect(run.status).toBe(2);
    expectRealOutput(run);
  }, 10000);
});
