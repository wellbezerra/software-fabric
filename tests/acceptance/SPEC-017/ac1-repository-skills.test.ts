import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  cli,
  frontMatter,
  MAX_SKILL_BYTES,
  ROLES,
  repo,
  repoSkillBytes,
  requiredFor,
  resultSection,
  skillBody,
} from './support.ts';

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SECTIONS = ['## Inputs', '## Procedure', '## Result', '## Never'];

/** Every rule of the spec for one skill, checked independently of the factory. */
async function problemsOf(role: string): Promise<string[]> {
  const text = (await repoSkillBytes(role)).toString('utf8');
  const problems: string[] = [];
  const front = frontMatter(text);
  if (!front) return [`${role}: no front matter`];
  const { fields } = front;
  if (fields.name !== role) problems.push(`${role}: name ${fields.name} differs from directory`);
  if (!fields.description?.trim()) problems.push(`${role}: empty description`);
  if (!SEMVER.test(fields.version ?? '')) problems.push(`${role}: version is not semver`);
  const body = skillBody(text);
  const positions = SECTIONS.map((heading) => body.search(new RegExp(`^${heading}$`, 'm')));
  if (positions.some((at) => at === -1)) {
    problems.push(`${role}: missing section`);
  } else if (positions.some((at, i) => i > 0 && at <= (positions[i - 1] ?? -1))) {
    problems.push(`${role}: sections out of order`);
  }
  if (Buffer.byteLength(text) > MAX_SKILL_BYTES) problems.push(`${role}: over 8 KB`);
  if (/^\| R-/m.test(text)) problems.push(`${role}: contains a rule table row`);
  const section = resultSection(body);
  for (const field of await requiredFor(role)) {
    if (!section.includes(`\`${field}\``)) problems.push(`${role}: result misses ${field}`);
  }
  return problems;
}

describe('SPEC-017 AC1: repository skills', () => {
  afterEach(cleanup);

  it('AC1: factory skills check exits 0 for the repository skills', async () => {
    const outcome = await cli(['skills', 'check']);
    expect(outcome.code).toBe(0);
  }, 10_000);

  it('AC1: every one of the five role skills exists and passes every rule', async () => {
    for (const role of ROLES) {
      const bytes = await readFile(join(repo, 'skills', role, 'SKILL.md')).catch(() => undefined);
      expect(bytes, `skills/${role}/SKILL.md exists`).toBeDefined();
      expect(await problemsOf(role)).toEqual([]);
    }
  }, 10_000);

  it('AC1: the same check passes when pointed at the skills directory explicitly', async () => {
    const outcome = await cli(['skills', 'check', '--dir', join(repo, 'skills')]);
    expect(outcome.code).toBe(0);
  }, 10_000);
});
