import { describe, expect, it } from 'vitest';
import { expectRealOutput, runFactory } from './support.ts';

describe('AC4: lookups fail loudly', () => {
  it('models get maintainer exits 2 with output', () => {
    const run = runFactory(['models', 'get', 'maintainer']);
    expect(run.status).toBe(2);
    expectRealOutput(run);
  }, 10000);

  it('models get validator --rail gemini exits 2 with output', () => {
    const run = runFactory(['models', 'get', 'validator', '--rail', 'gemini']);
    expect(run.status).toBe(2);
    expectRealOutput(run);
  }, 10000);

  it('positive control: a known role on a known rail still exits 0', () => {
    const run = runFactory(['models', 'get', 'validator', '--rail', 'claude']);
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe('claude-haiku-5-5');
  }, 10000);
});
