import { describe, expect, it } from 'vitest';
import { createRepo, removeRepo, runScript } from './support.ts';

const SCRIPT = 'scripts/ci/branch-policy.ts';

const CASES: ReadonlyArray<readonly [string, string, 0 | 1]> = [
  ['main', 'feature/x', 1],
  ['main', 'develop', 0],
  ['main', 'hotfix/login', 0],
  ['develop', 'spec/004-x', 0],
];

describe('AC3: only develop and hotfix branches reach main', () => {
  it.each(CASES)('--base %s --head %s exits %i', (base, head, status) => {
    const dir = createRepo();
    try {
      const result = runScript(dir, SCRIPT, ['--base', base, '--head', head]);
      expect(result.status).toBe(status);
      if (status === 1) {
        expect(result.output).toContain(head);
      }
    } finally {
      removeRepo(dir);
    }
  });
});
