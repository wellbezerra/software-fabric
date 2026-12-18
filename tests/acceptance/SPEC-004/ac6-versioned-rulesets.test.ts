import { describe, expect, it } from 'vitest';
import { readRepoRuleset, requiredContexts, ruleTypes } from './support.ts';

describe('AC6: the versioned rulesets hold the required rules', () => {
  const develop = readRepoRuleset('develop');
  const main = readRepoRuleset('main');

  it.each([
    ['develop', develop],
    ['main', main],
  ])('%s forbids deletion and force push and requires a pull request', (_name, ruleset) => {
    const types = ruleTypes(ruleset);
    expect(types).toContain('deletion');
    expect(types).toContain('non_fast_forward');
    expect(types).toContain('pull_request');
    expect(types).toContain('required_status_checks');
  });

  it('develop requires exactly the checks gate and commits', () => {
    expect([...requiredContexts(develop)].sort()).toEqual(['commits', 'gate']);
  });

  it('main requires gate, commits and branch-policy', () => {
    expect([...requiredContexts(main)].sort()).toEqual(['branch-policy', 'commits', 'gate']);
  });
});
