import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

it('the implementer skill leaves the merge to the factory and never merges a PR', () => {
  const skill = read('../../../skills/implementer/SKILL.md');
  expect(skill).toContain('## Update');
  expect(skill).not.toContain('git merge --no-ff');
  expect(skill).toContain('chore(SPEC-NNN): merge develop into the spec branch');
  expect(skill).toContain('Never merge a pull request');
  expect(skill).toContain('Never run `git merge`');
  expect(skill).not.toMatch(/Never merge, push/);
});

it('AGENTS.md says the implementer never merges a pull request', () => {
  const agents = read('../../../AGENTS.md').replace(/\s+/g, ' ');
  expect(agents).toContain('never merges a pull request');
});
