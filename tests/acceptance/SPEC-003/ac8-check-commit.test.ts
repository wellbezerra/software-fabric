import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attemptCommit,
  checkCommit,
  createFixture,
  createPlainDirectory,
  outputLines,
  removeFixture,
  VALID_FILE,
  writeFiles,
} from './support.ts';

const OVER_LIMIT = 'a'.repeat(20481);
const BAD_MESSAGE = 'update stuff\n';

describe('AC8: the checks run without git hooks, for the CI', () => {
  let hookDir = '';
  let hookOutput = '';

  beforeAll(() => {
    hookDir = createFixture();
    // Git stops at pre-commit when it refuses, so each hook needs its own commit.
    const sizeRefusal = attemptCommit(hookDir, 'data/blob.txt', 'feat: add data', OVER_LIMIT);
    const messageRefusal = attemptCommit(hookDir, 'src/ok.ts', 'update stuff');
    hookOutput = `${sizeRefusal.output}\n${messageRefusal.output}`;
  });

  afterAll(() => {
    if (hookDir !== '') {
      removeFixture(hookDir);
    }
  });

  it('exits 1 and prints the same problem lines as the hooks', () => {
    const dir = createPlainDirectory();
    try {
      writeFiles(dir, { 'data/blob.txt': OVER_LIMIT, 'src/ok.ts': VALID_FILE });
      const messageFile = join(dir, 'SPEC003-CHECK-MESSAGE');
      writeFileSync(messageFile, BAD_MESSAGE);

      const result = checkCommit(dir, messageFile, ['data/blob.txt', 'src/ok.ts']);
      expect(result.status).toBe(1);

      const hookLines = outputLines(hookOutput);
      expect(hookLines.length).toBeGreaterThanOrEqual(2);
      const checkLines = outputLines(result.output);
      for (const line of hookLines) {
        expect(checkLines).toContain(line);
      }
      expect(result.output).toContain('data/blob.txt');
      expect(result.output).toMatch(/header/i);
    } finally {
      removeFixture(dir);
    }
  });
});
