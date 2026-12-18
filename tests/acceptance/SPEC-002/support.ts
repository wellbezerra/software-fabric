import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Files = Record<string, string>;

export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

export const SECTIONS: readonly string[] = [
  'Project',
  'Rules',
  'Definition of Done',
  'Roles',
  'Delegation and subagents',
  'Safety',
  'Memory and resume',
  'Tracking',
  'Commits and pull requests',
];

const SECTION_BODY: Readonly<Record<string, readonly string[]>> = {
  Project: ['The software factory turns specs into verified code.'],
  'Definition of Done': ['- Every gate passes.'],
  Roles: ['- The planner writes specs.'],
  'Delegation and subagents': ['- Delegate searches with minimal context.'],
  Safety: ['- Never read .env files.'],
  'Memory and resume': ['- Decisions live in the owner vault.'],
  Tracking: ['- Every spec is an issue.'],
  'Commits and pull requests': ['- Use Conventional Commits.'],
};

export function ruleRow(id: string, rule: string, enforcement: string): string {
  return `| ${id} | ${rule} | ${enforcement} |`;
}

export const VALID_ROWS: readonly string[] = [
  ruleRow('R-01', 'Rules are enforced by a named check.', 'check: `package.json`'),
  ruleRow('R-02', 'Specs are planned before code.', 'planned: SPEC-004'),
  ruleRow('R-03', 'Reviewers judge the meaning of a change.', 'judgment: reviewer'),
];

export interface AgentsOptions {
  readonly sections?: readonly string[];
  readonly rows?: readonly string[];
}

export function agentsText(options: AgentsOptions = {}): string {
  const sections = options.sections ?? SECTIONS;
  const rows = options.rows ?? VALID_ROWS;
  const lines: string[] = [];
  for (const name of sections) {
    lines.push(`## ${name}`, '');
    if (name === 'Rules') {
      lines.push('| ID | Rule | Enforcement |', '| --- | --- | --- |', ...rows);
    } else {
      lines.push(...(SECTION_BODY[name] ?? []));
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function claudeText(extra: readonly string[] = []): string {
  return [
    '# Claude Code',
    '',
    '<!-- Tool adapter: the rules live in AGENTS.md. -->',
    '',
    '@AGENTS.md',
    ...extra,
  ]
    .join('\n')
    .concat('\n');
}

export interface AdrOptions {
  readonly title?: string;
  readonly status?: string;
  readonly date?: string;
  readonly sections?: readonly string[];
}

export function adrText(options: AdrOptions = {}): string {
  const sections = options.sections ?? ['Context', 'Decision', 'Consequences'];
  const lines = [
    '---',
    `status: ${options.status ?? 'accepted'}`,
    `date: ${options.date ?? '2026-12-18'}`,
    'supersedes: []',
    '---',
    '',
    `# ${options.title ?? 'A decision'}`,
    '',
  ];
  for (const name of sections) {
    lines.push(`## ${name}`, '', `${name} text.`, '');
  }
  return lines.join('\n');
}

export function validFiles(): Files {
  return {
    'AGENTS.md': agentsText(),
    'CLAUDE.md': claudeText(),
    'docs/adr/0001-first.md': adrText(),
  };
}

/** 1-based number of the only line of `text` that contains `needle`. */
export function lineNumber(text: string, needle: string): number {
  const matches = text
    .split('\n')
    .flatMap((line, index) => (line.includes(needle) ? [index + 1] : []));
  const [only] = matches;
  if (matches.length !== 1 || only === undefined) {
    throw new Error(`expected exactly one line containing "${needle}", found ${matches.length}`);
  }
  return only;
}

export function problemLines(output: string): string[] {
  return output.split('\n').filter((line) => line.trim() !== '');
}

function runNpm(cwd: string, script: string): RunResult {
  const run = spawnSync('npm', ['run', '-s', script], { cwd, encoding: 'utf8' });
  const stdout = run.stdout;
  const stderr = run.stderr;
  return { status: run.status, stdout, stderr, output: `${stdout}${stderr}` };
}

export function runCheck(cwd: string): RunResult {
  return runNpm(cwd, 'check:docs');
}

export function runGateFast(cwd: string): RunResult {
  return runNpm(cwd, 'gate:fast');
}

function copyFromRepo(dir: string, names: readonly string[]): void {
  for (const name of names) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(REPO_ROOT, name), target, { recursive: true });
  }
}

function writeFiles(dir: string, files: Files): void {
  for (const [name, body] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}

function removeFixture(dir: string): void {
  rmSync(join(dir, 'node_modules'), { force: true });
  rmSync(dir, { recursive: true, force: true });
}

/** A temp repository with package.json, scripts/ and src/ from this repo, plus the given docs. */
export function withDocsFixture<T>(files: Files, use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'spec002-'));
  try {
    copyFromRepo(dir, ['package.json', 'scripts', 'src']);
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
    writeFiles(dir, files);
    return use(dir);
  } finally {
    removeFixture(dir);
  }
}

/** A git-initialised copy of the repository's configuration, rules and sources. */
export function withRepoCopy<T>(use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'spec002-'));
  try {
    copyFromRepo(dir, [
      'package.json',
      'tsconfig.json',
      'biome.json',
      'vitest.config.ts',
      '.gitignore',
      'src',
      'scripts',
      'tests/unit',
      'AGENTS.md',
      'CLAUDE.md',
      'docs/adr',
    ]);
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
    const git = spawnSync('git', ['init', '-q'], { cwd: dir });
    if (git.status !== 0) {
      throw new Error(`git init failed in ${dir}`);
    }
    return use(dir);
  } finally {
    removeFixture(dir);
  }
}
