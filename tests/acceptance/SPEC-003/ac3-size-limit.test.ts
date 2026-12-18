import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptCommit, createFixture, removeFixture } from './support.ts';

const OVER_LIMIT = 20481;
const AT_LIMIT = 20480;
const LOCKFILE_BYTES = 30000;

describe('AC3: the 20 KB limit, with lockfiles exempt', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses a 20481-byte file, naming its path and size', () => {
    const result = attemptCommit(dir, 'data/over.txt', 'feat: add data', 'a'.repeat(OVER_LIMIT));
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('data/over.txt');
    expect(result.output).toContain(String(OVER_LIMIT));
  });

  it('accepts a 20480-byte file', () => {
    const result = attemptCommit(dir, 'data/at.txt', 'feat: add data', 'a'.repeat(AT_LIMIT));
    expect(result.status).toBe(0);
  });

  it('accepts a 30000-byte package-lock.json', () => {
    const lockfile = `{}${' '.repeat(LOCKFILE_BYTES - 2)}`;
    const result = attemptCommit(dir, 'package-lock.json', 'chore: update lock', lockfile);
    expect(result.status).toBe(0);
  });
});
