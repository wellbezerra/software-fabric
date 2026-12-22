import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

it('the implementer skill allows git merge only in an update packet and never merges a PR', () => {
  const skill = read('../../../skills/implementer/SKILL.md');
  expect(skill).toContain('## Update');
  expect(skill).toContain('git merge --no-ff --no-commit <develop SHA>');
  expect(skill).toContain('Never merge a pull request');
  expect(skill).toContain(
    'Never run `git merge` except of the recorded develop SHA in an update packet',
  );
  expect(skill).not.toMatch(/Never merge, push/);
});

it('AGENTS.md says the implementer never merges a pull request', () => {
  const agents = read('../../../AGENTS.md').replace(/\s+/g, ' ');
  expect(agents).toContain('never merges a pull request');
});
