import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

export type JsonObject = Record<string, unknown>;

export interface CliResult {
  readonly status: number | null;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');
export const EXAMPLES_DIR = join(REPO_ROOT, 'schemas', 'examples');

export const SHA = 'ab'.repeat(20);
export const PREV_HASH = 'cd'.repeat(32);

const MODULE_ERROR = /Cannot find module|ERR_MODULE_NOT_FOUND/;

/** Runs `node scripts/factory.ts validate <args>` from the repository root. */
export function runValidate(args: readonly string[]): CliResult {
  const result = spawnSync('node', ['scripts/factory.ts', 'validate', ...args], {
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

/** A failing run must print at least one problem line, and must not be a missing-script error. */
export function expectRealProblems(result: CliResult): void {
  expect(result.output).not.toMatch(MODULE_ERROR);
  expect(outputLines(result.output).length).toBeGreaterThan(0);
}

export function createDir(): string {
  return mkdtempSync(join(tmpdir(), 'spec005-'));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeJson(dir: string, name: string, value: unknown): string {
  const file = join(dir, name);
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

export function writeText(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text);
  return file;
}

export function without(value: JsonObject, key: string): JsonObject {
  const copy: JsonObject = { ...value };
  delete copy[key];
  return copy;
}

/** A valid `result.v1` document for the implementer role. */
export function implementerResult(): JsonObject {
  return {
    schema: 'result.v1',
    spec: 'SPEC-005',
    role: 'implementer',
    model: 'claude-sonnet',
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1500,
    status: 'READY',
    files: ['src/contracts/validate.ts'],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  };
}

/** A `result.v1` document for the validator role, with the given verdict and criteria. */
export function validatorResult(verdict: string, criteria: JsonObject[]): JsonObject {
  return {
    schema: 'result.v1',
    spec: 'SPEC-005',
    role: 'validator',
    model: 'claude-haiku',
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:05:00Z',
    duration_ms: 4200,
    verdict,
    criteria,
  };
}

/** A `result.v1` document for the reviewer or pr-reviewer role. */
export function reviewResult(
  role: 'reviewer' | 'pr-reviewer',
  verdict: string,
  findings: JsonObject[],
): JsonObject {
  return {
    schema: 'result.v1',
    spec: 'SPEC-005',
    role,
    model: 'claude-opus',
    tool: 'claude-code',
    head_sha: SHA,
    started_at: '2026-12-18T10:10:00Z',
    duration_ms: 2100,
    verdict,
    findings,
  };
}

/** A valid `ledger-event.v1` line for the transition from `from` to `to`. */
export function ledgerEvent(from: string | null, to: string, prev: string | null): JsonObject {
  return {
    schema: 'ledger-event.v1',
    ts: '2026-12-18T10:00:00Z',
    spec: 'SPEC-005',
    issue: 7,
    from,
    to,
    role: 'implementer',
    model: 'claude-sonnet',
    tool: 'claude-code',
    verdict: null,
    notes: null,
    prev,
  };
}

/** A valid `packet.v1` document. */
export function packet(): JsonObject {
  return {
    schema: 'packet.v1',
    spec: 'SPEC-005',
    issue: 7,
    role: 'implementer',
    rail: 'claude',
    model: 'claude-sonnet',
    base_sha: SHA,
    reads: ['docs/specs/**'],
    writes: ['src/contracts/**'],
    result_path: 'results/SPEC-005.json',
  };
}
