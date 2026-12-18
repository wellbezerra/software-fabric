import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptCommit, commitCount, createFixture, removeFixture, runGit } from './support.ts';

describe('AC2: no commits on main or develop', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses a commit on main, naming the branch', () => {
    expect(runGit(dir, ['checkout', '-q', '-b', 'main']).status).toBe(0);
    const result = attemptCommit(dir, 'src/feature.ts', 'feat: x');
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('main');
    expect(commitCount(dir)).toBe(0);
  });

  it('refuses a commit on develop, naming the branch', () => {
    expect(runGit(dir, ['checkout', '-q', '-b', 'develop']).status).toBe(0);
    const result = attemptCommit(dir, 'src/feature.ts', 'feat: x');
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('develop');
    expect(commitCount(dir)).toBe(0);
  });

  it('accepts a commit on spec/999-x, creating one commit', () => {
    expect(runGit(dir, ['checkout', '-q', '-b', 'spec/999-x']).status).toBe(0);
    const result = attemptCommit(dir, 'src/feature.ts', 'feat: x');
    expect(result.status).toBe(0);
    expect(commitCount(dir)).toBe(1);
  });
});
