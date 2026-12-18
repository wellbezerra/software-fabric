import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  commitWith,
  createRepo,
  mustGit,
  problemGroups,
  removeRepo,
  runScript,
  SUPPRESSION,
  shortSha,
} from './support.ts';

const SCRIPT = 'scripts/ci/check-pr-commits.ts';

describe('AC2: --no-verify commits are caught, and git-generated merges pass', () => {
  let dir = '';
  let badBase = '';
  let suppressionShort = '';
  let wipShort = '';
  let mergeBase = '';
  let mergeHead = '';
  let badResult = { status: null as number | null, output: '' };
  let mergeResult = { status: null as number | null, output: '' };

  beforeAll(() => {
    dir = createRepo();
    commitWith(dir, 'chore: init', { 'README.md': '# fixture\n' });
    badBase = mustGit(dir, ['rev-parse', 'HEAD']);

    const suppression = commitWith(dir, 'feat(SPEC-004): add guard', {
      'src/guard.ts': `${SUPPRESSION}\nexport const guard = 1;\n`,
    });
    const wip = commitWith(dir, 'wip', { 'notes/wip.txt': 'draft\n' });
    suppressionShort = shortSha(dir, suppression);
    wipShort = shortSha(dir, wip);
    const badHead = wip;
    const bad = runScript(dir, SCRIPT, ['--base', badBase, '--head', badHead]);
    badResult = { status: bad.status, output: bad.output };

    // Merge scenario: develop diverges from a side branch, then a --no-ff merge with git's message.
    mustGit(dir, ['checkout', '-q', '-b', 'spec/004-side', badBase]);
    const side = commitWith(dir, 'feat(SPEC-004): add side', { 'notes/side.txt': 'side\n' });
    mustGit(dir, ['checkout', '-q', 'develop']);
    mergeBase = commitWith(dir, 'feat(SPEC-004): add main notes', { 'notes/main.txt': 'main\n' });
    mustGit(dir, ['merge', '-q', '--no-ff', '--no-edit', side]);
    mergeHead = mustGit(dir, ['rev-parse', 'HEAD']);
    const merged = runScript(dir, SCRIPT, ['--base', mergeBase, '--head', mergeHead]);
    mergeResult = { status: merged.status, output: merged.output };
  });

  afterAll(() => {
    if (dir !== '') {
      removeRepo(dir);
    }
  });

  it('exits 1 for the --no-verify range, with problem lines', () => {
    expect(badResult.status).toBe(1);
    expect(problemGroups(badResult.output).size).toBeGreaterThan(0);
  });

  it('groups a problem under the suppression commit, naming the .ts file', () => {
    const groups = problemGroups(badResult.output);
    expect(groups.has(suppressionShort)).toBe(true);
    expect((groups.get(suppressionShort) ?? []).join('\n')).toMatch(/src\/guard\.ts/);
  });

  it('groups a problem under the wip commit, naming the header', () => {
    const groups = problemGroups(badResult.output);
    expect(groups.has(wipShort)).toBe(true);
    expect((groups.get(wipShort) ?? []).join('\n')).toMatch(/wip/);
  });

  it('exits 0 for the range ending in git-generated merge commit', () => {
    const parents = mustGit(dir, ['rev-list', '--parents', '-n', '1', mergeHead]).split(' ');
    expect(parents).toHaveLength(3);
    expect(mergeResult.status).toBe(0);
    expect(mergeResult.output).not.toMatch(/Cannot find module|MODULE_NOT_FOUND/);
  });
});
