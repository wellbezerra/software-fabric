import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AI_TRAILER,
  BIG_FILE,
  commitWith,
  createRepo,
  problemGroups,
  type RunResult,
  removeRepo,
  runScript,
  shortSha,
} from './support.ts';

const SCRIPT = 'scripts/ci/check-pr-commits.ts';

describe('AC1: every commit of a pull request is re-checked', () => {
  let dir = '';
  let result: RunResult = { status: null, stdout: '', output: '' };
  let validShort = '';
  let trailerShort = '';
  let bigShort = '';

  beforeAll(() => {
    dir = createRepo();
    const base = commitWith(dir, 'chore: init', { 'README.md': '# fixture\n' });
    const valid = commitWith(dir, 'feat(SPEC-004): add notes', { 'notes/valid.txt': 'ok\n' });
    const trailer = commitWith(dir, `feat(SPEC-004): add trailer\n\n${AI_TRAILER}`, {
      'notes/trailer.txt': 'x\n',
    });
    const big = commitWith(dir, 'feat(SPEC-004): add blob', { 'data/big.txt': BIG_FILE });
    validShort = shortSha(dir, valid);
    trailerShort = shortSha(dir, trailer);
    bigShort = shortSha(dir, big);
    result = runScript(dir, SCRIPT, ['--base', base, '--head', big]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeRepo(dir);
    }
  });

  it('exits 1 with problem lines', () => {
    expect(result.status).toBe(1);
    expect(problemGroups(result.output).size).toBeGreaterThan(0);
  });

  it('has exactly two problem groups, keyed by the short SHAs of the two bad commits', () => {
    const groups = problemGroups(result.output);
    expect([...groups.keys()].sort()).toEqual([trailerShort, bigShort].sort());
  });

  it('gives the trailer commit a problem line about the attribution', () => {
    const lines = problemGroups(result.output).get(trailerShort) ?? [];
    expect(lines.join('\n')).toMatch(/co-?authored|trailer|attribution|claude/i);
  });

  it('gives the 21 KB commit a problem line naming its file', () => {
    const lines = problemGroups(result.output).get(bigShort) ?? [];
    expect(lines.join('\n')).toMatch(/data\/big\.txt/);
  });

  it('says nothing about the valid commit', () => {
    expect(problemGroups(result.output).size).toBeGreaterThan(0);
    expect(result.output).not.toContain(validShort);
  });
});
