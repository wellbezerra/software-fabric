import { describe, expect, it } from 'vitest';
import { checkBranchPolicy, checkCommit, formatBadCommit } from '../../../src/ci/index.ts';

describe('checkBranchPolicy', () => {
  it('rejects other heads into main', () => {
    expect(checkBranchPolicy('main', 'feature/x')[0]).toContain('feature/x');
  });
  it.each([
    ['main', 'develop'],
    ['main', 'hotfix/login'],
    ['develop', 'spec/004-x'],
  ])('accepts %s <- %s', (base, head) => {
    expect(checkBranchPolicy(base, head)).toEqual([]);
  });
});

describe('checkCommit', () => {
  it('passes a clean commit and a git merge message', () => {
    expect(checkCommit('feat: add a thing\n', [])).toEqual([]);
    expect(checkCommit('Merge branch x into y\n', [])).toEqual([]);
  });
  it('does not apply the branch rule', () => {
    expect(checkCommit('fix: ok', [{ path: 'a.md', size: 1, content: 'x' }])).toEqual([]);
  });
  it('reports a bad header', () => {
    expect(checkCommit('wip', [])).toHaveLength(1);
  });
});

describe('formatBadCommit', () => {
  it('is empty without problems and uses 7 characters of the sha', () => {
    expect(formatBadCommit('abcdef0123', 's', [])).toEqual([]);
    expect(formatBadCommit('abcdef0123', 's', ['p'])[0]).toBe('abcdef0 s');
  });
});
