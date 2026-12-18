import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AI_BANNER,
  AI_TRAILER,
  attemptCommit,
  createFixture,
  HUMAN_TRAILER,
  removeFixture,
  VALID_HEADER,
} from './support.ts';

const withBody = (body: string): string => `${VALID_HEADER}\n\n${body}\n`;

describe('AC7: AI attribution is refused, human co-authors are accepted', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses an AI co-author trailer', () => {
    const result = attemptCommit(dir, 'src/t1.ts', withBody(AI_TRAILER));
    expect(result.status).not.toBe(0);
  });

  it('refuses an AI banner line', () => {
    const result = attemptCommit(dir, 'src/t2.ts', withBody(AI_BANNER));
    expect(result.status).not.toBe(0);
  });

  it('accepts a human co-author trailer', () => {
    const result = attemptCommit(dir, 'src/t3.ts', withBody(HUMAN_TRAILER));
    expect(result.status).toBe(0);
  });
});
