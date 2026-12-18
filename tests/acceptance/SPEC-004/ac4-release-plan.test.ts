import { describe, expect, it } from 'vitest';
import { commitWith, createRepo, mustGit, removeRepo, runScript } from './support.ts';

const SCRIPT = 'scripts/release-plan.ts';

interface ReleasePlan {
  readonly version: unknown;
  readonly specs: unknown;
}

function parsePlan(stdout: string): ReleasePlan {
  const parsed: unknown = JSON.parse(stdout);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('release plan is not an object');
  }
  return parsed as ReleasePlan;
}

function tag(dir: string, name: string): void {
  mustGit(dir, ['tag', '-a', name, '-m', name]);
}

function init(dir: string): void {
  commitWith(dir, 'chore: init', { 'README.md': '# fixture\n' });
}

describe('AC4: the batch version and notes come from all commits since the last tag', () => {
  it('a fix and a feat since v0.1.0 give v0.2.0 and the two specs', () => {
    const dir = createRepo();
    try {
      init(dir);
      tag(dir, 'v0.1.0');
      commitWith(dir, 'fix(SPEC-005): a', { 'notes/a.txt': 'a\n' });
      commitWith(dir, 'feat(SPEC-006): b', { 'notes/b.txt': 'b\n' });
      const result = runScript(dir, SCRIPT, []);
      expect(result.status).toBe(0);
      const plan = parsePlan(result.stdout);
      expect(plan.version).toBe('v0.2.0');
      expect(plan.specs).toEqual(['SPEC-005', 'SPEC-006']);
    } finally {
      removeRepo(dir);
    }
  });

  it('a lone fix since v0.1.0 gives v0.1.1 and no specs', () => {
    const dir = createRepo();
    try {
      init(dir);
      tag(dir, 'v0.1.0');
      commitWith(dir, 'fix: c', { 'notes/c.txt': 'c\n' });
      const result = runScript(dir, SCRIPT, []);
      expect(result.status).toBe(0);
      const plan = parsePlan(result.stdout);
      expect(plan.version).toBe('v0.1.1');
      expect(plan.specs).toEqual([]);
    } finally {
      removeRepo(dir);
    }
  });

  it('a breaking change since v0.2.0 gives v1.0.0', () => {
    const dir = createRepo();
    try {
      init(dir);
      tag(dir, 'v0.2.0');
      commitWith(dir, 'feat(SPEC-007)!: d', { 'notes/d.txt': 'd\n' });
      const result = runScript(dir, SCRIPT, []);
      expect(result.status).toBe(0);
      const plan = parsePlan(result.stdout);
      expect(plan.version).toBe('v1.0.0');
      expect(plan.specs).toEqual(['SPEC-007']);
    } finally {
      removeRepo(dir);
    }
  });

  it('with no tag, the first release is v0.1.0 and each spec is listed once', () => {
    const dir = createRepo();
    try {
      init(dir);
      commitWith(dir, 'feat(SPEC-001): e', { 'notes/e.txt': 'e\n' });
      commitWith(dir, 'docs(SPEC-001): f', { 'notes/f.txt': 'f\n' });
      const result = runScript(dir, SCRIPT, []);
      expect(result.status).toBe(0);
      const plan = parsePlan(result.stdout);
      expect(plan.version).toBe('v0.1.0');
      expect(plan.specs).toEqual(['SPEC-001']);
    } finally {
      removeRepo(dir);
    }
  });
});
