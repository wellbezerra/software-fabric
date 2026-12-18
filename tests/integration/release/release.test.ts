import { describe, expect, it } from 'vitest';
import { commit, git, run, tempRepo } from '../ci/helpers.ts';

function plan(tag: string | null, subjects: string[]) {
  const dir = tempRepo();
  commit(dir, 'chore: root');
  if (tag) git(dir, 'tag', tag);
  for (const s of subjects) commit(dir, s);
  const r = run(dir, 'scripts/release-plan.ts');
  expect(r.code).toBe(0);
  return JSON.parse(r.out);
}

describe('release-plan', () => {
  it('(a) minor with specs', () => {
    expect(plan('v0.1.0', ['fix(SPEC-005): a', 'feat(SPEC-006): b'])).toEqual({
      version: 'v0.2.0',
      previous: 'v0.1.0',
      bump: 'minor',
      specs: ['SPEC-005', 'SPEC-006'],
    });
  });
  it('(b) patch', () => {
    expect(plan('v0.1.0', ['fix: c']).version).toBe('v0.1.1');
  });
  it('(c) major', () => {
    const p = plan('v0.2.0', ['feat(SPEC-007)!: d']);
    expect([p.version, p.specs]).toEqual(['v1.0.0', ['SPEC-007']]);
  });
  it('(d) no tag', () => {
    const p = plan(null, ['feat(SPEC-001): e', 'docs(SPEC-001): f']);
    expect([p.version, p.previous, p.specs]).toEqual(['v0.1.0', null, ['SPEC-001']]);
  });
});
