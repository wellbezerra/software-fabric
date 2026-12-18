import { describe, expect, it } from 'vitest';
import { latestTag, planRelease } from '../../../src/release/index.ts';

const c = (subject: string, body = '') => ({ subject, body });

describe('latestTag', () => {
  it('picks the highest version, ignoring other tags', () => {
    expect(latestTag(['v0.2.0', 'v0.10.0', 'v0.9.9', 'x', 'v1.0'])).toBe('v0.10.0');
    expect(latestTag([])).toBeNull();
  });
});

describe('planRelease', () => {
  it('starts at v0.1.0 without a tag', () => {
    const plan = planRelease(null, [c('feat(SPEC-001): e'), c('docs(SPEC-001): f')]);
    expect(plan).toEqual({ version: 'v0.1.0', previous: null, bump: 'minor', specs: ['SPEC-001'] });
  });
  it('bumps minor on feat, patch on fix', () => {
    expect(planRelease('v0.1.0', [c('fix(SPEC-005): a'), c('feat(SPEC-006): b')]).version).toBe(
      'v0.2.0',
    );
    expect(planRelease('v0.1.0', [c('fix: c'), c('whatever')]).version).toBe('v0.1.1');
  });
  it('bumps major on ! or BREAKING CHANGE', () => {
    expect(planRelease('v0.2.0', [c('feat(SPEC-007)!: d')]).version).toBe('v1.0.0');
    expect(planRelease('v1.2.3', [c('fix: d', 'x\n\nBREAKING CHANGE: y')]).version).toBe('v2.0.0');
  });
  it('lists specs once, ascending', () => {
    const plan = planRelease('v0.1.0', [
      c('fix(SPEC-010): a'),
      c('fix(SPEC-002): b'),
      c('fix(SPEC-010): c'),
    ]);
    expect(plan.specs).toEqual(['SPEC-002', 'SPEC-010']);
  });
});
