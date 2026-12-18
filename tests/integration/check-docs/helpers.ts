import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');

export const sectionNames = [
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

export const header = ['| ID | Rule | Enforcement |', '| --- | --- | --- |'];

export function agents(rows: string[], names: string[] = sectionNames): string {
  const parts = ['# AGENTS.md', ''];
  for (const name of names) {
    parts.push(`## ${name}`, '');
    if (name === 'Rules') parts.push(...header, ...rows, '');
    else parts.push('Text.', '');
  }
  return parts.join('\n');
}

export const goodRows = ['| R-01 | Lint passes | check: `biome.json` |'];

export function adr(options: { status?: string; sections?: string[] } = {}): string {
  const sections = options.sections ?? ['Context', 'Decision', 'Consequences'];
  return [
    '---',
    `status: ${options.status ?? 'accepted'}`,
    'date: 2026-12-18',
    'supersedes: []',
    '---',
    '',
    '# Title',
    '',
    ...sections.flatMap((name) => [`## ${name}`, '', 'Text.', '']),
  ].join('\n');
}

export const adapter = [
  '# CLAUDE.md',
  '',
  '<!-- Rules live in AGENTS.md. -->',
  '',
  '@AGENTS.md',
  '',
].join('\n');

export function validFiles(): Record<string, string> {
  return {
    'AGENTS.md': agents(goodRows),
    'CLAUDE.md': adapter,
    'biome.json': '{}\n',
    'docs/adr/0001-first.md': adr(),
  };
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs `node scripts/check-docs.ts` in a temp directory holding the given files. */
export function runCheckDocs(files: Record<string, string>, remove: string[] = []): RunResult {
  const dir = mkdtempSync(join(tmpdir(), 'check-docs-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    cpSync(join(repoRoot, 'scripts', 'check-docs.ts'), join(dir, 'scripts', 'check-docs.ts'));
    cpSync(join(repoRoot, 'src', 'docs'), join(dir, 'src', 'docs'), { recursive: true });
    for (const [path, content] of Object.entries({ ...validFiles(), ...files })) {
      if (remove.includes(path)) continue;
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    const result = spawnSync('node', ['scripts/check-docs.ts'], { cwd: dir, encoding: 'utf8' });
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
