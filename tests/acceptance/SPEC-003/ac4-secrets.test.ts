import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptCommit, createFixture, GITHUB_TOKEN, removeFixture } from './support.ts';

describe('AC4: secret files and secret text are refused without echoing the secret', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses a staged .env', () => {
    const result = attemptCommit(dir, '.env', 'feat: add env', 'LOG=1\n');
    expect(result.status).not.toBe(0);
  });

  it('refuses a staged config/.env.local', () => {
    const result = attemptCommit(dir, 'config/.env.local', 'feat: add env', 'LOG=1\n');
    expect(result.status).not.toBe(0);
  });

  it('accepts a staged .env.example', () => {
    const result = attemptCommit(dir, '.env.example', 'feat: add env', '# placeholders only\n');
    expect(result.status).toBe(0);
  });

  it('refuses src/a.ts holding a GitHub token, naming the kind and not the token', () => {
    const body = `export const token = '${GITHUB_TOKEN}';\n`;
    const result = attemptCommit(dir, 'src/a.ts', 'feat: add client', body);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('GitHub token');
    expect(result.output).not.toContain(GITHUB_TOKEN);
  });
});
