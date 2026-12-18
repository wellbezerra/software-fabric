import { describe, expect, it } from 'vitest';
import { commit, git, run, tempRepo } from './helpers.ts';

const SUPPRESSION = `// ${'biome' + '-ignore'} lint/x: no\nexport const a = 1;\n`;

describe('check-pr-commits', () => {
  it('reports each bad commit and not the valid one', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    const good = commit(dir, 'feat: good', { 'a.txt': 'a' });
    const ai = commit(dir, `fix: ai\n\nCo-Authored-By: ${'Clau' + 'de'} <n@example.com>`);
    const big = commit(dir, 'fix: big', { 'big.txt': 'x'.repeat(21 * 1024) });
    const r = run(dir, 'scripts/ci/check-pr-commits.ts', '--base', base, '--head', big);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${ai.slice(0, 7)} fix: ai`);
    expect(r.err).toContain(`${big.slice(0, 7)} fix: big`);
    expect(r.err).toContain('big.txt');
    expect(r.err).not.toContain(good.slice(0, 7));
  });

  it('catches --no-verify commits and lets git merges pass', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    commit(dir, 'feat: a', { 'a.ts': SUPPRESSION });
    const head = commit(dir, 'wip', { 'b.txt': 'b' });
    const r = run(dir, 'scripts/ci/check-pr-commits.ts', '--base', base, '--head', head);
    expect(r.code).toBe(1);
    expect(r.err).toContain('a.ts:1');
    expect(r.err).toContain('"wip"');

    const m = tempRepo();
    commit(m, 'chore: root', { 'r.txt': 'r' });
    git(m, 'checkout', '-q', '-b', 'side');
    commit(m, 'feat: side', { 's.txt': 's' });
    git(m, 'checkout', '-q', 'work');
    commit(m, 'feat: main', { 'm.txt': 'm' });
    const mbase = git(m, 'rev-parse', 'HEAD');
    git(m, 'merge', '-q', '--no-ff', '--no-verify', 'side');
    const ok = run(m, 'scripts/ci/check-pr-commits.ts', '--base', mbase, '--head', 'HEAD');
    expect([ok.code, ok.err]).toEqual([0, '']);
  });

  it('exits 2 without arguments', () => {
    expect(run(tempRepo(), 'scripts/ci/check-pr-commits.ts').code).toBe(2);
  });
});

describe('branch-policy', () => {
  it.each([
    ['main', 'feature/x', 1],
    ['main', 'develop', 0],
    ['main', 'hotfix/login', 0],
    ['develop', 'spec/004-x', 0],
  ])('%s <- %s exits %i', (base, head, code) => {
    const r = run(tempRepo(), 'scripts/ci/branch-policy.ts', '--base', base, '--head', head);
    expect(r.code).toBe(code);
    if (code === 1) expect(r.err).toContain(head);
  });
});
