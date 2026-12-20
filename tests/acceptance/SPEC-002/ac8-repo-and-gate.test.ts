import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { REPO_ROOT, runCheck, runGateFast, withRepoCopy } from './support.ts';

describe('AC8: the repository passes, and gate:fast enforces the docs check', () => {
  let repositoryGate: ReturnType<typeof runGateFast>;

  beforeAll(() => {
    repositoryGate = runGateFast(REPO_ROOT);
  }, 60_000);

  it('npm run check:docs exits 0 in the repository', () => {
    const run = runCheck(REPO_ROOT);
    expect(run.status).toBe(0);
  });

  it('npm run gate:fast exits 0 in the repository', () => {
    expect(repositoryGate.status).toBe(0);
  });

  it('npm run gate:fast fails when a fixture CLAUDE.md gains a rule line', () => {
    withRepoCopy((dir) => {
      appendFileSync(join(dir, 'CLAUDE.md'), 'Always run the tests twice.\n');
      const run = runGateFast(dir);
      expect(run.status).not.toBe(0);
      expect(run.output).toContain('CLAUDE.md:');
    });
  });
});
