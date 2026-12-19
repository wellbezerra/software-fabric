import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  checkSkills,
  formatProblem,
  loadSkill,
  SKILL_ROLES,
  validateSkillText,
} from '../../../src/skills/index.ts';

const skillsDir = fileURLToPath(new URL('../../../skills/', import.meta.url));
const text = (role: string) => readFileSync(join(skillsDir, role, 'SKILL.md'), 'utf8');

it('the repository skills are valid', () => {
  const problems = checkSkills(skillsDir).map(formatProblem);
  expect(problems).toEqual([]);
});

it.each(SKILL_ROLES)('%s skill is valid on its own', (role) => {
  expect(validateSkillText(role, text(role))).toEqual([]);
});

it('names the skill and the defect for each kind of problem', () => {
  const good = text('implementer');
  const cases: [string, string, RegExp][] = [
    ['name', good.replace('name: implementer', 'name: other'), /does not equal the directory/],
    ['version', good.replace('version: 1.2.0', 'version: 1.0'), /not semver/],
    ['description', good.replace(/description: .*/, 'description:'), /description is missing/],
    ['section', good.replace('## Never', '## Nope'), /"## Never" is missing/],
    [
      'order',
      good
        .replace('## Inputs', '## Zzz')
        .replace('## Procedure', '## Inputs')
        .replace('## Zzz', '## Procedure'),
      /out of order/,
    ],
    ['size', `${good}\n${'x'.repeat(9000)}`, /over the 8192 byte limit/],
    ['field', good.replace(/`deviations`/g, '`other`'), /required field `deviations`/],
    ['row', `${good}\n| R-01 | Lint | check |\n`, /rule table row/],
    ['front matter', good.replace(/^---/, 'x'), /no front matter/],
  ];
  for (const [, changed, expected] of cases)
    expect(validateSkillText('implementer', changed).join('\n')).toMatch(expected);
});

it('reports a missing skill file by name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-unit-'));
  try {
    const problems = checkSkills(dir);
    expect(problems).toHaveLength(5);
    expect(formatProblem(problems[0] as { skill: string; message: string })).toMatch(
      /^skill planner: .*does not exist/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('loads the body without front matter and hashes the exact bytes', () => {
  const loaded = loadSkill(skillsDir, 'validator');
  expect(loaded.name).toBe('validator');
  expect(loaded.version).toMatch(/^\d+\.\d+\.\d+$/);
  expect(loaded.body.startsWith('---')).toBe(false);
  expect(loaded.body).toContain('## Inputs');
  expect(loaded.sha256).toMatch(/^[0-9a-f]{64}$/);
});

it('loadSkill refuses a missing or invalid skill naming it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-unit-'));
  try {
    expect(() => loadSkill(dir, 'reviewer')).toThrow(/skill reviewer/);
    mkdirSync(join(dir, 'reviewer'));
    writeFileSync(join(dir, 'reviewer', 'SKILL.md'), 'no front matter');
    expect(() => loadSkill(dir, 'reviewer')).toThrow(/skill reviewer: .*front matter/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
