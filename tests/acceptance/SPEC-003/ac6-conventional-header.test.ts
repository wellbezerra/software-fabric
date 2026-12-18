import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptCommit, createFixture, removeFixture } from './support.ts';

const LONG_HEADER = `fix: ${'x'.repeat(96)}`;

describe('AC6: messages follow Conventional Commits', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses "update stuff", naming the header problem', () => {
    const result = attemptCommit(dir, 'src/h1.ts', 'update stuff');
    expect(result.status).not.toBe(0);
    expect(result.output).toMatch(/header/i);
  });

  it('accepts "feat(SPEC-003): add hooks"', () => {
    const result = attemptCommit(dir, 'src/h2.ts', 'feat(SPEC-003): add hooks');
    expect(result.status).toBe(0);
  });

  it("accepts git's own merge message", () => {
    const result = attemptCommit(dir, 'src/h3.ts', "Merge branch 'develop' into spec/999-x");
    expect(result.status).toBe(0);
  });

  it('refuses a 101-character header, naming the header problem', () => {
    expect(LONG_HEADER.length).toBe(101);
    const result = attemptCommit(dir, 'src/h4.ts', LONG_HEADER);
    expect(result.status).not.toBe(0);
    expect(result.output).toMatch(/header/i);
  });
});
