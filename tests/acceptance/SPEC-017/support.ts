import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repo, 'scripts/factory.ts');
export const ROLES = ['planner', 'implementer', 'validator', 'reviewer', 'pr-reviewer'];
export const MAX_SKILL_BYTES = 8 * 1024;
const cases: string[] = [];

export interface Cli {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SkillFields {
  name?: string;
  description?: string;
  version?: string;
}

/** Runs `node scripts/factory.ts <args>` in `cwd`. The PATH is the caller's, no secrets are passed. */
export function cli(args: string[], cwd: string = repo): Promise<Cli> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd,
      env: { HOME: process.env.HOME ?? '', PATH: process.env.PATH ?? '', NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) =>
      resolve({ code: code ?? -1, stdout: stdout.trim(), stderr: stderr.trim() }),
    );
    child.stdin.end();
  });
}

/** The non-empty stderr lines, one per diagnostic. */
export function diagnosticLines(stderr: string): string[] {
  return stderr.split('\n').filter((line) => line.trim() !== '');
}

/** An isolated temp copy of the repository's skills directory. Removed by `cleanup`. */
export async function skillsCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec017-'));
  cases.push(dir);
  const skills = join(dir, 'skills');
  await cp(join(repo, 'skills'), skills, { recursive: true });
  return skills;
}

/** The files git tracks in the repository and the working tree holds, relative to its root. */
function trackedFiles(): string[] {
  return execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path !== '' && !/(^|\/)(\.git|\.factory|node_modules)(\/|$)/.test(path))
    .filter((path) => existsSync(join(repo, path)));
}

/** An isolated temp copy of the repository's tracked files (no git state, runs or node_modules). */
export async function repoCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec017-repo-'));
  cases.push(dir);
  await Promise.all(
    trackedFiles().map(async (path) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await cp(join(repo, path), join(dir, path));
    }),
  );
  await symlink(join(repo, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

export async function cleanup(): Promise<void> {
  await Promise.all(cases.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}

/** The skill file bytes as they sit in the repository. */
export async function repoSkillBytes(role: string): Promise<Buffer> {
  return readFile(join(repo, 'skills', role, 'SKILL.md'));
}

export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Front matter fields, read as plain `key: value` lines between the `---` fences. */
export function frontMatter(text: string): { block: string; fields: SkillFields } | undefined {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return undefined;
  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? '').split('\n')) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (pair) fields[pair[1] ?? ''] = (pair[2] ?? '').replace(/^["']|["']$/g, '');
  }
  return { block: match[0], fields };
}

export function skillBody(text: string): string {
  const front = frontMatter(text);
  return front ? text.slice(front.block.length) : text;
}

export function versionOf(text: string): string {
  const version = frontMatter(text)?.fields.version;
  if (!version) throw new Error('skill has no version in its front matter');
  return version;
}

/** Fields `schemas/result.v1.json` requires for a role: top level plus the role's own rule. */
export async function requiredFor(role: string): Promise<string[]> {
  const schema = JSON.parse(await readFile(join(repo, 'schemas/result.v1.json'), 'utf8')) as {
    required: string[];
    allOf: {
      if: { properties: { role: { const?: string; enum?: string[] } } };
      then: { required: string[] };
    }[];
  };
  const own = schema.allOf
    .filter((rule) => {
      const role_ = rule.if.properties.role;
      return role_.const === role || (role_.enum ?? []).includes(role);
    })
    .flatMap((rule) => rule.then.required);
  return [...new Set([...schema.required, ...own])];
}

/** The `## Result` section, from its heading up to the next `## ` heading or the end. */
export function resultSection(body: string): string {
  const start = body.indexOf('\n## Result');
  if (start === -1) return '';
  const next = body.indexOf('\n## ', start + 1);
  return body.slice(start, next === -1 ? body.length : next);
}

export async function writeSkill(skills: string, role: string, text: string): Promise<void> {
  await writeFile(join(skills, role, 'SKILL.md'), text);
}

/** The skill body the way a prompt carries it (no front matter), and its front matter block. */
export async function readSkillBody(role: string): Promise<{ body: string; block: string }> {
  const text = (await repoSkillBytes(role)).toString('utf8');
  return { body: skillBody(text).trim(), block: frontMatter(text)?.block ?? '' };
}
