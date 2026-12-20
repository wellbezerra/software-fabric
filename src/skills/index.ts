import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The five roles that have a skill, in `skills/<role>/SKILL.md`. */
export const SKILL_ROLES = ['planner', 'implementer', 'validator', 'reviewer', 'pr-reviewer'];
/** The body sections every skill has, in this order. */
export const SKILL_SECTIONS = ['Inputs', 'Procedure', 'Result', 'Never'];
/** Size limit of one skill file in bytes. */
export const SKILL_MAX_BYTES = 8 * 1024;

const COMMON_FIELDS = [
  'schema',
  'spec',
  'role',
  'model',
  'tool',
  'head_sha',
  'started_at',
  'duration_ms',
];
/** Fields `schemas/result.v1.json` requires per role, on top of the common ones. */
const ROLE_FIELDS: Record<string, string[]> = {
  planner: [],
  implementer: ['status', 'files', 'gates', 'deviations'],
  validator: ['verdict', 'criteria'],
  reviewer: ['verdict', 'findings'],
  'pr-reviewer': ['verdict', 'findings', 'pr'],
};
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** One thing wrong with one skill. */
export interface SkillProblem {
  skill: string;
  message: string;
}

/** A skill as the factory uses it. `sha256` is the hash of the exact file bytes. */
export interface LoadedSkill {
  name: string;
  version: string;
  sha256: string;
  /** The text after the front matter. */
  body: string;
}

interface Parsed {
  meta: Record<string, string>;
  body: string;
}

function parse(text: string): Parsed | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const pair = /^([A-Za-z_][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (pair) meta[pair[1] as string] = (pair[2] as string).replace(/^(["'])(.*)\1$/, '$2');
  }
  return { meta, body: text.slice(match[0].length) };
}

function sections(body: string): { name: string; text: string }[] {
  const found: { name: string; text: string }[] = [];
  let inFence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^## (.+?)\s*$/.exec(line);
    if (heading) found.push({ name: heading[1] as string, text: '' });
    else if (found.length > 0) (found[found.length - 1] as { text: string }).text += `${line}\n`;
  }
  return found;
}

/** Validates the exact text of one skill. `role` is the directory name. Returns messages. */
export function validateSkillText(role: string, text: string): string[] {
  const out: string[] = [];
  const size = Buffer.byteLength(text);
  if (size > SKILL_MAX_BYTES) out.push(`is ${size} bytes, over the ${SKILL_MAX_BYTES} byte limit`);
  const parsed = parse(text);
  if (!parsed) return [...out, 'has no front matter (--- block) at the top'];
  const { meta, body } = parsed;
  if (meta.name !== role)
    out.push(`name "${meta.name ?? ''}" does not equal the directory name "${role}"`);
  if (!meta.description) out.push('description is missing or empty');
  if (!meta.version || !SEMVER.test(meta.version))
    out.push(`version "${meta.version ?? ''}" is not semver`);
  const found = sections(body);
  const names = found.map((s) => s.name);
  const missing = SKILL_SECTIONS.filter((s) => !names.includes(s));
  for (const section of missing) out.push(`section "## ${section}" is missing`);
  if (missing.length === 0) {
    const order = names.filter((n) => SKILL_SECTIONS.includes(n));
    if (order.join('|') !== SKILL_SECTIONS.join('|'))
      out.push(
        `sections are out of order: ${order.join(', ')}; expected ${SKILL_SECTIONS.join(', ')}`,
      );
  }
  const result = found.find((s) => s.name === 'Result')?.text ?? '';
  for (const field of [...COMMON_FIELDS, ...(ROLE_FIELDS[role] ?? [])])
    if (!result.includes(`\`${field}\``))
      out.push(`section "## Result" does not name the required field \`${field}\``);
  body.split(/\r?\n/).forEach((line, index) => {
    if (line.startsWith('| R-')) out.push(`body line ${index + 1} is a rule table row`);
  });
  return out;
}

/** Validates the five skills under `dir` (default layout `<dir>/<role>/SKILL.md`). */
export function checkSkills(dir: string): SkillProblem[] {
  const problems: SkillProblem[] = [];
  for (const role of SKILL_ROLES) {
    const file = join(dir, role, 'SKILL.md');
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      problems.push({ skill: role, message: `${file} does not exist or cannot be read` });
      continue;
    }
    for (const message of validateSkillText(role, text)) problems.push({ skill: role, message });
  }
  return problems;
}

/** Formats a problem as one diagnostic line. */
export function formatProblem(problem: SkillProblem): string {
  return `skill ${problem.skill}: ${problem.message}`;
}

/**
 * Loads and validates the skill of one role. Throws an Error naming the skill when it is missing or
 * invalid. The hash covers the exact bytes read.
 */
export function loadSkill(dir: string, role: string): LoadedSkill {
  const file = join(dir, role, 'SKILL.md');
  if (!SKILL_ROLES.includes(role) || !existsSync(file))
    throw new Error(`skill ${role}: ${file} does not exist`);
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  const problems = validateSkillText(role, text);
  if (problems.length > 0) throw new Error(`skill ${role}: ${problems.join('; ')}`);
  const parsed = parse(text) as Parsed;
  return {
    name: parsed.meta.name as string,
    version: parsed.meta.version as string,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    body: parsed.body.replace(/^\s*\n/, ''),
  };
}
