import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  cli,
  diagnosticLines,
  requiredFor,
  resultSection,
  skillBody,
  skillsCopy,
} from './support.ts';

/** Removes one `## ` section, from its heading up to the next heading. */
function withoutSection(text: string, heading: string): string {
  const parts = text.split(/(?=\n## )/);
  return parts.filter((part) => !part.startsWith(`\n${heading}`)).join('');
}

/** Swaps the positions of two `## ` sections. */
function swapSections(text: string, first: string, second: string): string {
  const parts = text.split(/(?=\n## )/);
  const a = parts.findIndex((part) => part.startsWith(`\n${first}`));
  const b = parts.findIndex((part) => part.startsWith(`\n${second}`));
  if (a === -1 || b === -1) throw new Error('section not found in the fixture skill');
  [parts[a], parts[b]] = [parts[b] ?? '', parts[a] ?? ''];
  return parts.join('');
}

/** Renames one backticked field, only inside the `## Result` section. */
function renameResultField(text: string, field: string): string {
  const section = resultSection(skillBody(text));
  const edited = section.replaceAll(`\`${field}\``, `\`${field}_renamed\``);
  return text.replace(section, edited);
}

const longFiller = `\n${'lorem ipsum dolor sit amet consectetur '.repeat(400)}\n`;

interface Defect {
  name: string;
  role: string;
  /** The skill text to write, or `undefined` to delete the file. */
  edit: (text: string, role: string) => Promise<string | undefined> | string | undefined;
}

const defects: Defect[] = [
  { name: 'a missing file', role: 'planner', edit: () => undefined },
  {
    name: 'a name that differs from its directory',
    role: 'reviewer',
    edit: (text) => text.replace(/^name:.*$/m, 'name: reviewr'),
  },
  {
    name: 'a non-semver version',
    role: 'validator',
    edit: (text) => text.replace(/^version:.*$/m, 'version: 1.0'),
  },
  {
    name: 'a missing section',
    role: 'implementer',
    edit: (text) => withoutSection(text, '## Never'),
  },
  {
    name: 'a misordered section',
    role: 'pr-reviewer',
    edit: (text) => swapSections(text, '## Result', '## Never'),
  },
  { name: 'a size over 8 KB', role: 'planner', edit: (text) => `${text}${longFiller}` },
  {
    name: 'a missing required result field',
    role: 'implementer',
    edit: async (text, role) => {
      const field = (await requiredFor(role)).at(-1) ?? '';
      return renameResultField(text, field);
    },
  },
  {
    name: 'a rule table row',
    role: 'validator',
    edit: (text) =>
      `${text}\n| R-01 | Lint and format errors fail the gate | check: biome.json |\n`,
  },
];

async function skillFile(skills: string, role: string): Promise<string> {
  return join(skills, role, 'SKILL.md');
}

describe('SPEC-017 AC2: skill refusals', () => {
  afterEach(cleanup);

  it.each(defects)(
    'AC2: refuses $name with exit 1 and one diagnostic line for it',
    async ({ role, edit }) => {
      const skills = await skillsCopy();
      const file = await skillFile(skills, role);
      const edited = await edit(await readFile(file, 'utf8'), role);
      if (edited === undefined) await rm(file);
      else await writeFile(file, edited);
      const outcome = await cli(['skills', 'check', '--dir', skills]);
      expect(outcome.code).toBe(1);
      const lines = diagnosticLines(outcome.stderr);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(role);
    },
    10_000,
  );

  it('AC2: names the result field the skill no longer lists', async () => {
    const skills = await skillsCopy();
    const file = await skillFile(skills, 'implementer');
    await writeFile(file, renameResultField(await readFile(file, 'utf8'), 'status'));
    const outcome = await cli(['skills', 'check', '--dir', skills]);
    expect(outcome.code).toBe(1);
    expect(diagnosticLines(outcome.stderr).join('\n')).toContain('status');
  }, 10_000);

  it('AC2: prints one diagnostic per problem when two skills are broken', async () => {
    const skills = await skillsCopy();
    const planner = await skillFile(skills, 'planner');
    await writeFile(
      planner,
      (await readFile(planner, 'utf8')).replace(/^version:.*$/m, 'version: x'),
    );
    await rm(await skillFile(skills, 'validator'));
    const outcome = await cli(['skills', 'check', '--dir', skills]);
    expect(outcome.code).toBe(1);
    const lines = diagnosticLines(outcome.stderr);
    expect(lines).toHaveLength(2);
    expect(lines.join('\n')).toContain('planner');
    expect(lines.join('\n')).toContain('validator');
  }, 10_000);
});
