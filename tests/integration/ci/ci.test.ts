import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commit, git, ROOT, run, tempRepo } from './helpers.ts';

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

describe('check-pr-commits protected suite', () => {
  it('keeps the acceptance suite apart, one commit at a time', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    const a = commit(dir, 'feat(SPEC-007): x', {
      'src/a.ts': 'a',
      'tests/acceptance/SPEC-007/a.test.ts': 'a',
    });
    const b = commit(dir, 'test(SPEC-007): y', { 'tests/acceptance/SPEC-007/b.test.ts': 'b' });
    const c = commit(dir, 'test(SPEC-007): z', { 'tests/acceptance/SPEC-003/c.test.ts': 'c' });
    const script = 'scripts/ci/check-pr-commits.ts';
    expect(run(dir, script, '--base', base, '--head', a).code).toBe(1);
    expect(run(dir, script, '--base', a, '--head', b).code).toBe(0);
    const bad = run(dir, script, '--base', b, '--head', c);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('SPEC-003');
  });

  it('skips merge commits', () => {
    const m = tempRepo();
    commit(m, 'chore: root', { 'r.txt': 'r' });
    git(m, 'checkout', '-q', '-b', 'side');
    commit(m, 'test(SPEC-001): side', { 'tests/acceptance/SPEC-001/s.ts': 's' });
    git(m, 'checkout', '-q', 'work');
    const base = commit(m, 'feat: main', { 'm.txt': 'm' });
    git(m, 'merge', '-q', '--no-ff', '--no-verify', '-m', 'Merge side', 'side');
    const r = run(m, 'scripts/ci/check-pr-commits.ts', '--base', base, '--head', 'HEAD');
    expect([r.code, r.err]).toEqual([0, '']);
  });

  it('skips only the protected-suite rule for target main', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    const mixed = commit(dir, 'feat(SPEC-007): x', {
      'src/a.ts': 'a',
      'tests/acceptance/SPEC-007/a.test.ts': 'a',
    });
    const wip = commit(dir, 'wip', { 'w.txt': 'w' });
    const script = 'scripts/ci/check-pr-commits.ts';
    const range = ['--base', base, '--head', mixed];
    expect(run(dir, script, ...range).code).toBe(1);
    expect(run(dir, script, ...range, '--target', 'develop').code).toBe(1);
    expect(run(dir, script, ...range, '--target', 'main').code).toBe(0);
    expect(run(dir, script, '--base', mixed, '--head', wip, '--target', 'main').code).toBe(1);
  });

  it('exits 2 for --target without a value', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    expect(
      run(dir, 'scripts/ci/check-pr-commits.ts', '--base', base, '--head', base, '--target').code,
    ).toBe(2);
  });
});

describe('check-pr-commits exception list', () => {
  /** A copy of the script next to its own exception file, sharing the real src. */
  function scriptWith(exceptions: string): string {
    const tool = mkdtempSync(join(tmpdir(), 'sf-exc-'));
    mkdirSync(join(tool, 'scripts', 'ci'), { recursive: true });
    cpSync(
      join(ROOT, 'scripts/ci/check-pr-commits.ts'),
      join(tool, 'scripts/ci/check-pr-commits.ts'),
    );
    writeFileSync(join(tool, 'scripts/ci/commit-exceptions.json'), exceptions);
    symlinkSync(join(ROOT, 'src'), join(tool, 'src'));
    return join(tool, 'scripts/ci/check-pr-commits.ts');
  }
  const spawn = (script: string, cwd: string, base: string, head: string) =>
    run(cwd, relative(ROOT, script), '--base', base, '--head', head);

  it('skips only the listed sha and prints the skip', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    const bad = commit(dir, '034-factory-version (#122)');
    const other = commit(dir, 'not conventional either');
    const list = JSON.stringify([{ sha: bad, reason: 'old squash', issue: 124 }]);
    const script = scriptWith(list);
    const r = spawn(script, dir, base, 'HEAD');
    expect(r.code).toBe(1);
    expect(r.err).toContain(`skipped ${bad}: old squash (#124)`);
    expect(r.err).toContain(other.slice(0, 7));
    expect(r.err).not.toContain(`${bad.slice(0, 7)} `);
  });

  it('exits 0 when every bad commit is listed', () => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    const bad = commit(dir, 'bad subject');
    const script = scriptWith(JSON.stringify([{ sha: bad, reason: 'r', issue: 1 }]));
    expect(spawn(script, dir, base, 'HEAD').code).toBe(0);
  });

  it.each([
    ['not json'],
    ['{}'],
    [JSON.stringify([{ sha: 'abc', reason: 'r', issue: 1 }])],
    [JSON.stringify([{ sha: 'a'.repeat(40), reason: '', issue: 1 }])],
    [JSON.stringify([{ sha: 'a'.repeat(40), reason: 'r', issue: 1.5 }])],
  ])('exits 2 on a malformed list %s', (text) => {
    const dir = tempRepo();
    const base = commit(dir, 'chore: base');
    expect(spawn(scriptWith(text), dir, base, 'HEAD').code).toBe(2);
  });
});
