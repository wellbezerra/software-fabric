import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Files = Record<string, string>;
export type JsonObject = Record<string, unknown>;

export interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly output: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..', '..');

// Built at runtime so that this file never contains the literals the repo's hooks refuse.
const glue = (...parts: string[]): string => parts.join('');
export const AI_TRAILER = glue('Co-Authored-By: ', 'Claude <noreply@', 'anthropic.com>');
export const SUPPRESSION = glue('// biome', '-ignore lint: x');
export const BIG_FILE = 'a'.repeat(21 * 1024);

export const RULESET_FILES = {
  develop: '.github/rulesets/develop.json',
  main: '.github/rulesets/main.json',
} as const;

function execute(cwd: string, command: string, args: readonly string[]): RunResult {
  const result = spawnSync(command, [...args], { cwd, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}`,
  };
}

/** Runs a repo script with `node`, from `cwd`. `script` is relative to the repository root. */
export function runScript(cwd: string, script: string, args: readonly string[]): RunResult {
  return execute(cwd, 'node', [join(REPO_ROOT, script), ...args]);
}

export function git(cwd: string, args: readonly string[]): RunResult {
  return execute(cwd, 'git', args);
}

export function mustGit(cwd: string, args: readonly string[]): string {
  const result = git(cwd, args);
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.output}`);
  }
  return result.stdout.trim();
}

/** A temp repository on `develop`, with a local identity and no signing. */
export function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec004-'));
  try {
    mustGit(dir, ['init', '-q', '-b', 'develop']);
    mustGit(dir, ['config', 'user.name', 'Test']);
    mustGit(dir, ['config', 'user.email', 'test@example.com']);
    mustGit(dir, ['config', 'commit.gpgsign', 'false']);
  } catch (error) {
    removeRepo(dir);
    throw error;
  }
  return dir;
}

export function removeRepo(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

export function writeFiles(dir: string, files: Files): void {
  for (const [name, body] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}

/** Writes and stages `files`, then commits with --no-verify. Returns the full SHA. */
export function commitWith(dir: string, message: string, files: Files = {}): string {
  writeFiles(dir, files);
  const names = Object.keys(files);
  if (names.length > 0) {
    mustGit(dir, ['add', '--', ...names]);
  }
  mustGit(dir, ['commit', '-q', '--no-verify', '--allow-empty', '-m', message]);
  return mustGit(dir, ['rev-parse', 'HEAD']);
}

/** The 7-character short SHA of `sha`. */
export function shortSha(dir: string, sha: string): string {
  return mustGit(dir, ['rev-parse', '--short=7', sha]);
}

const PROBLEM_HEADER = /^([0-9a-f]{7}) /;

/**
 * Groups script output by the short SHA that starts each block: a `<sha7> <subject>` line,
 * followed by its problem lines. Each entry holds the non-empty lines after the header.
 */
export function problemGroups(output: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of output.split('\n')) {
    const sha = PROBLEM_HEADER.exec(line)?.[1];
    if (sha !== undefined) {
      current = [];
      groups.set(sha, current);
    } else if (current !== undefined && line.trim() !== '') {
      current.push(line.trim());
    }
  }
  return groups;
}

export function outputLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function asObject(value: unknown, what: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${what} is not an object`);
  }
  return value as JsonObject;
}

/** The repo's ruleset file, parsed. */
export function readRepoRuleset(name: keyof typeof RULESET_FILES): JsonObject {
  const parsed: unknown = JSON.parse(readFileSync(join(REPO_ROOT, RULESET_FILES[name]), 'utf8'));
  return asObject(parsed, RULESET_FILES[name]);
}

export function ruleList(ruleset: JsonObject): JsonObject[] {
  const rules = ruleset.rules;
  if (!Array.isArray(rules)) {
    throw new Error('rules is not an array');
  }
  return rules.map((rule: unknown) => asObject(rule, 'rule'));
}

export function ruleTypes(ruleset: JsonObject): string[] {
  return ruleList(ruleset).map((rule) => String(rule.type));
}

function checkEntries(ruleset: JsonObject): JsonObject[] {
  return ruleList(ruleset)
    .filter((rule) => rule.type === 'required_status_checks')
    .flatMap((rule) => {
      const parameters = asObject(rule.parameters, 'parameters');
      const checks = parameters.required_status_checks;
      if (!Array.isArray(checks)) {
        throw new Error('required_status_checks is not an array');
      }
      return checks.map((check: unknown) => asObject(check, 'required check'));
    });
}

/** The `context` of every required status check of the ruleset. */
export function requiredContexts(ruleset: JsonObject): string[] {
  return checkEntries(ruleset).map((check) => {
    const context = check.context;
    if (typeof context !== 'string') {
      throw new Error('required check has no context');
    }
    return context;
  });
}

/** A deep copy of the ruleset without the required check named `context`. */
export function withoutCheck(ruleset: JsonObject, context: string): JsonObject {
  const copy = structuredClone(ruleset);
  for (const rule of ruleList(copy)) {
    if (rule.type !== 'required_status_checks') {
      continue;
    }
    const parameters = asObject(rule.parameters, 'parameters');
    const checks = parameters.required_status_checks;
    if (Array.isArray(checks)) {
      parameters.required_status_checks = checks.filter(
        (check: unknown) => asObject(check, 'required check').context !== context,
      );
    }
  }
  return copy;
}

/** Writes a live-rulesets file (a JSON array) inside `dir` and returns its path. */
export function writeLiveFile(dir: string, name: string, rulesets: readonly JsonObject[]): string {
  const file = join(dir, name);
  writeFileSync(file, `${JSON.stringify(rulesets, null, 2)}\n`);
  return file;
}
