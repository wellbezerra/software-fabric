import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

export interface CliResult {
  readonly status: number | null;
  readonly output: string;
}

/** A section of the spec body: its level-2 heading text and its body. */
export type Entry = readonly [heading: string, body: string];

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

const MODULE_ERROR = /Cannot find module|ERR_MODULE_NOT_FOUND/;

/** Runs `node scripts/factory.ts check <args>` with the repository root as cwd. */
export function runCheck(args: readonly string[]): CliResult {
  const result = spawnSync('node', ['scripts/factory.ts', 'check', ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

export function outputLines(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** A failing run must print at least one problem line, and must not be a missing-module error. */
export function expectRealProblems(result: CliResult): void {
  expect(result.output).not.toMatch(MODULE_ERROR);
  expect(outputLines(result.output).length).toBeGreaterThan(0);
}

/** Problem lines that name the given file (by base name) and match the pattern. */
export function linesFor(output: string, file: string, pattern: RegExp): string[] {
  const name = file.split('/').pop() ?? file;
  return outputLines(output).filter((line) => line.includes(name) && pattern.test(line));
}

export function createDir(): string {
  return mkdtempSync(join(tmpdir(), 'spec006-'));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeSpec(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

/** Replaces exactly one front matter line that starts with the prefix; fails the test if none does. */
export function replaceLine(front: readonly string[], prefix: string, lines: string[]): string[] {
  const index = front.findIndex((line) => line.startsWith(prefix));
  if (index === -1) {
    throw new Error(`fixture has no front matter line starting with "${prefix}"`);
  }
  return [...front.slice(0, index), ...lines, ...front.slice(index + 1)];
}

/** The valid base spec's front matter, in the order of the spec.v1 keys. */
export const BASE_FRONT: readonly string[] = [
  'id: SPEC-090',
  'title: Sample factory check spec',
  'milestone: M1',
  'issue: 8',
  'kind: factory',
  'risk: medium',
  'protected_paths: []',
  'flags: []',
  'depends_on: []',
  'deferred_proofs: []',
  'budget: default',
];

export const BASE_HEADING = '# SPEC-090: Sample factory check spec';

export function criterion(
  number: number,
  options: { heading?: string; layer?: string; omitThen?: boolean } = {},
): string {
  const lines = [
    `### ${options.heading ?? `AC${number}: Sample criterion ${number}`}`,
    '',
    '- Given a sample spec',
    '- When it is checked',
  ];
  if (options.omitThen !== true) {
    lines.push('- Then it passes');
  }
  lines.push(`- layer: ${options.layer ?? 'unit'}`, '- proof: exit 0', '');
  return lines.join('\n');
}

export function criteriaBody(blocks: readonly string[]): string {
  return blocks.join('\n');
}

export const BASE_ENTRIES: readonly Entry[] = [
  ['Objective', 'A valid sample spec that the acceptance tests change in one place at a time.'],
  ['Context', 'A fixture for the acceptance tests of the spec format.'],
  ['Domain rules', '- The fixture is a valid spec.'],
  ['Acceptance criteria', criteriaBody([criterion(1), criterion(2)])],
  ['Contracts and interfaces', '- None.'],
  ['Expected files', '- `tests/acceptance/SPEC-090/**`'],
  ['Non-goals', '- None.'],
  ['Docs impact', '- None.'],
];

/** Renders a spec. `closeFront: false` leaves the front matter without its closing `---`. */
export function render(
  options: {
    front?: readonly string[];
    heading?: string;
    entries?: readonly Entry[];
    closeFront?: boolean;
  } = {},
): string {
  const front = options.front ?? BASE_FRONT;
  const entries = options.entries ?? BASE_ENTRIES;
  const heading = options.heading ?? BASE_HEADING;
  const closing = options.closeFront === false ? '' : '---\n';
  const sections = entries.map(([name, body]) => `## ${name}\n\n${body}\n`).join('\n');
  return `---\n${front.join('\n')}\n${closing}\n${heading}\n\n${sections}`;
}
