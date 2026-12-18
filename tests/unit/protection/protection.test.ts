import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diffRuleset, type Ruleset } from '../../../src/protection/index.ts';

const load = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../.github/rulesets/${name}.json`, import.meta.url), 'utf8'),
  ) as Ruleset & {
    rules: Array<{
      type: string;
      parameters?: { required_status_checks?: Array<{ context: string }> };
    }>;
  };
const checksOf = (r: ReturnType<typeof load>) =>
  r.rules
    .find((x) => x.type === 'required_status_checks')
    ?.parameters?.required_status_checks?.map((c) => c.context);

describe('versioned rulesets', () => {
  it.each([
    ['develop', ['gate', 'commits']],
    ['main', ['gate', 'commits', 'branch-policy']],
  ])('%s holds the required rules', (name, checks) => {
    const r = load(name);
    const types = r.rules.map((x) => x.type);
    expect(types).toEqual(expect.arrayContaining(['deletion', 'non_fast_forward', 'pull_request']));
    expect(checksOf(r)).toEqual(checks);
    expect(r.enforcement).toBe('active');
    expect(r.bypass_actors).toEqual([]);
  });
});

describe('diffRuleset', () => {
  const want = load('develop');
  it('is clean on an equal ruleset, even with extra live fields', () => {
    const live = { ...structuredClone(want), id: 1, node_id: 'x' };
    expect(diffRuleset(want, live)).toEqual([]);
  });
  it('names a missing check', () => {
    const live = structuredClone(want);
    live.rules = live.rules.map((x) =>
      x.type === 'required_status_checks'
        ? {
            ...x,
            parameters: {
              ...x.parameters,
              required_status_checks:
                x.parameters?.required_status_checks?.filter((c) => c.context !== 'commits') ?? [],
            },
          }
        : x,
    );
    const out = diffRuleset(want, live);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('protect-develop');
    expect(out[0]).toContain('commits');
  });
  it('names a missing rule, a changed field and a missing ruleset', () => {
    const live = structuredClone(want);
    live.rules = live.rules.filter((x) => x.type !== 'deletion');
    live.enforcement = 'disabled';
    const out = diffRuleset(want, live);
    expect(out.some((l) => l.includes('deletion'))).toBe(true);
    expect(out.some((l) => l.includes('enforcement'))).toBe(true);
    expect(diffRuleset(want, undefined)[0]).toContain('protect-develop');
  });
});
