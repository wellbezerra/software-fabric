import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFixture,
  createPlainDirectory,
  removeFixture,
  runGit,
  runPrepare,
} from './support.ts';

describe('AC1: installing points git at the hooks, and is harmless outside git', () => {
  it('sets core.hooksPath to .githooks in a repository', () => {
    const dir = createFixture({ install: false });
    try {
      expect(runPrepare(dir).status).toBe(0);
      const config = runGit(dir, ['config', '--local', '--get', 'core.hooksPath']);
      expect(config.output.trim()).toBe('.githooks');
    } finally {
      removeFixture(dir);
    }
  });

  it('exits 0 and creates no .git outside a repository', () => {
    const dir = createPlainDirectory();
    try {
      const run = runPrepare(dir);
      expect(run.status).toBe(0);
      expect(existsSync(join(dir, '.git'))).toBe(false);
    } finally {
      removeFixture(dir);
    }
  });
});
