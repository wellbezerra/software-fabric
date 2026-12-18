import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

export type JsonObject = Record<string, unknown>;

export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');
export const MODELS_FILE = join(REPO_ROOT, 'models.yaml');

const MODULE_ERROR = /Cannot find module|ERR_MODULE_NOT_FOUND/;
const SPEC = 'SPEC-007';
const SHA = 'ab'.repeat(20);

function execute(cwd: string, command: string, args: readonly string[]): RunResult {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}`,
  };
}

/** Runs `node scripts/factory.ts <args>` from the repository root. */
export function runFactory(args: readonly string[]): RunResult {
  return execute(REPO_ROOT, 'node', [join(REPO_ROOT, 'scripts', 'factory.ts'), ...args]);
}

/** Runs a repository script with node, from `cwd`. `script` is relative to the repository root. */
export function runScript(cwd: string, script: string, args: readonly string[]): RunResult {
  return execute(cwd, 'node', [join(REPO_ROOT, script), ...args]);
}

export function git(cwd: string, args: readonly string[]): RunResult {
  return execute(cwd, 'git', args);
}

/** A failing run must not be a missing-module error, and must print something. */
export function expectRealOutput(run: RunResult): void {
  expect(run.output).not.toMatch(MODULE_ERROR);
  expect(run.output.trim()).not.toBe('');
}

/** Some single output line names every term in `terms`. */
export function expectLineNaming(output: string, terms: readonly string[]): void {
  const lines = output.split('\n');
  const hit = lines.some((line) => terms.every((term) => line.includes(term)));
  expect(hit, `no output line names ${terms.join(' and ')}:\n${output}`).toBe(true);
}

export function createDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeText(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

export function writeJson(dir: string, name: string, value: unknown): string {
  return writeText(dir, name, `${JSON.stringify(value, null, 2)}\n`);
}

export function readModels(): string {
  return readFileSync(MODELS_FILE, 'utf8');
}

// ---------------------------------------------------------------------------
// Textual edits of models.yaml. The `yaml` package is not a dependency of this
// worktree, so the copies are made by editing block-style lines of the repository's
// own file. Every helper throws when the structure it needs is not there.
// ---------------------------------------------------------------------------

interface Block {
  readonly start: number;
  readonly end: number;
  readonly indent: number;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isContent = (line: string): boolean => {
  const trimmed = line.trim();
  return trimmed !== '' && !trimmed.startsWith('#');
};

function findKey(lines: readonly string[], key: string, from: number, to: number): number {
  const pattern = new RegExp(`^\\s*${key}:(\\s|$)`);
  for (let i = from; i < to; i++) {
    if (pattern.test(lines[i] ?? '')) {
      return i;
    }
  }
  return -1;
}

function blockOf(lines: readonly string[], key: string, from: number, to: number): Block {
  const start = findKey(lines, key, from, to);
  if (start < 0) {
    throw new Error(`models.yaml has no "${key}" key`);
  }
  const indent = indentOf(lines[start] ?? '');
  let end = start + 1;
  while (end < to && (!isContent(lines[end] ?? '') || indentOf(lines[end] ?? '') > indent)) {
    end++;
  }
  return { start, end, indent };
}

function railBlock(lines: readonly string[], rail: string): Block {
  const rails = blockOf(lines, 'rails', 0, lines.length);
  return blockOf(lines, rail, rails.start + 1, rails.end);
}

function roleBlock(lines: readonly string[], rail: string, role: string): Block {
  const railB = railBlock(lines, rail);
  return blockOf(lines, role, railB.start + 1, railB.end);
}

/** Indentation of the direct children of `block`. */
function childIndent(lines: readonly string[], block: Block): number {
  for (let i = block.start + 1; i < block.end; i++) {
    if (isContent(lines[i] ?? '')) {
      return indentOf(lines[i] ?? '');
    }
  }
  throw new Error(`models.yaml block at line ${block.start + 1} has no children`);
}

/** Index of the direct child line of `block` whose key is `key`, or -1. */
function childIndex(lines: readonly string[], block: Block, key: string): number {
  const ci = childIndent(lines, block);
  for (let i = block.start + 1; i < block.end; i++) {
    const line = lines[i] ?? '';
    if (isContent(line) && indentOf(line) === ci && line.trimStart().startsWith(`${key}:`)) {
      return i;
    }
  }
  return -1;
}

function getField(lines: readonly string[], block: Block, key: string): string {
  const idx = childIndex(lines, block, key);
  if (idx < 0) {
    throw new Error(`models.yaml has no "${key}" field at line ${block.start + 1}`);
  }
  return (lines[idx] ?? '')
    .trim()
    .slice(key.length + 1)
    .trim();
}

function setField(lines: string[], block: Block, key: string, value: string): void {
  const ci = childIndent(lines, block);
  const text = `${' '.repeat(ci)}${key}: ${value}`;
  const idx = childIndex(lines, block, key);
  if (idx >= 0) {
    lines[idx] = text;
  } else {
    lines.splice(block.start + 1, 0, text);
  }
}

/** The value of `key` for `role` under `rail` in the repository's models.yaml. */
export function roleField(rail: string, role: string, key: string): string {
  const lines = readModels().split('\n');
  return getField(lines, roleBlock(lines, rail, role), key);
}

/** The text with the `key` field of `role` under `rail` set to `value`. */
export function withRoleField(
  text: string,
  rail: string,
  role: string,
  key: string,
  value: string,
): string {
  const lines = text.split('\n');
  setField(lines, roleBlock(lines, rail, role), key, value);
  return lines.join('\n');
}

/** The text with the `fallbacks` list of `role` under `rail` replaced by `models`. */
export function withRoleFallbacks(
  text: string,
  rail: string,
  role: string,
  models: readonly string[],
): string {
  const lines = text.split('\n');
  const block = roleBlock(lines, rail, role);
  const ci = childIndent(lines, block);
  const items = models.map((model) => `${' '.repeat(ci + 2)}- ${model}`);
  const idx = childIndex(lines, block, 'fallbacks');
  if (idx < 0) {
    lines.splice(block.start + 1, 0, `${' '.repeat(ci)}fallbacks:`, ...items);
    return lines.join('\n');
  }
  let last = idx;
  while (last + 1 < block.end && /^\s*-\s/.test(lines[last + 1] ?? '')) {
    last++;
  }
  lines.splice(idx, last - idx + 1, `${' '.repeat(ci)}fallbacks:`, ...items);
  return lines.join('\n');
}

/** The text without the `role` entry under `rail`. */
export function withoutRole(text: string, rail: string, role: string): string {
  const lines = text.split('\n');
  const block = roleBlock(lines, rail, role);
  lines.splice(block.start, block.end - block.start);
  return lines.join('\n');
}

/** The text with an extra rail named `name`, holding only a planner, listed first under `rails`. */
export function withExtraRail(text: string, name: string): string {
  const lines = text.split('\n');
  const rails = blockOf(lines, 'rails', 0, lines.length);
  const ri = childIndent(lines, rails);
  lines.splice(
    rails.start + 1,
    0,
    `${' '.repeat(ri)}${name}:`,
    `${' '.repeat(ri + 2)}planner:`,
    `${' '.repeat(ri + 4)}model: ${name}-planner-1`,
  );
  return lines.join('\n');
}

/** Writes a copy of models.yaml text into a fresh temp directory and returns its path. */
export function writeModelsCopy(dir: string, name: string, text: string): string {
  return writeText(dir, name, text);
}

// ---------------------------------------------------------------------------
// result.v1 documents (valid per schemas/result.v1.json) for spec SPEC-007.
// ---------------------------------------------------------------------------

export function implementerResult(model: string, files: readonly string[]): JsonObject {
  return {
    schema: 'result.v1',
    spec: SPEC,
    role: 'implementer',
    model,
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1500,
    status: 'READY',
    files: [...files],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  };
}

export function validatorResult(model: string): JsonObject {
  return {
    schema: 'result.v1',
    spec: SPEC,
    role: 'validator',
    model,
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:05:00Z',
    duration_ms: 4200,
    verdict: 'VALIDATED',
    criteria: [{ id: 'AC1', status: 'pass', duration_ms: 900 }],
  };
}

export function reviewerResult(role: 'reviewer' | 'pr-reviewer', model: string): JsonObject {
  return {
    schema: 'result.v1',
    spec: SPEC,
    role,
    model,
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:10:00Z',
    duration_ms: 2100,
    verdict: 'APPROVED',
    findings: [],
    ...(role === 'pr-reviewer' ? { pr: 7 } : {}),
  };
}

// ---------------------------------------------------------------------------
// Temp git repositories for check-pr-commits.
// ---------------------------------------------------------------------------

export function mustGit(cwd: string, args: readonly string[]): string {
  const result = git(cwd, args);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.output}`);
  }
  return result.stdout.trim();
}

/** A temp repository on `develop` with a local identity and no hooks. */
export function createRepo(): string {
  const dir = createDir('spec007-');
  mustGit(dir, ['init', '-q', '-b', 'develop']);
  mustGit(dir, ['config', 'user.name', 'Test']);
  mustGit(dir, ['config', 'user.email', 'test@example.com']);
  mustGit(dir, ['config', 'commit.gpgsign', 'false']);
  return dir;
}

/** Writes and stages `files`, then commits with --no-verify. Returns the full SHA. */
export function commitWith(dir: string, message: string, files: Record<string, string>): string {
  for (const [name, body] of Object.entries(files)) {
    writeText(dir, name, body);
  }
  const names = Object.keys(files);
  if (names.length > 0) {
    mustGit(dir, ['add', '--', ...names]);
  }
  mustGit(dir, ['commit', '-q', '--no-verify', '--allow-empty', '-m', message]);
  return mustGit(dir, ['rev-parse', 'HEAD']);
}
