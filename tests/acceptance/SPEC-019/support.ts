import { spawn } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
// Shared CLI harness (SPEC-018): temp Git repositories with an armed factory, fake gates and an
// external owner key. The fixture spec is SPEC-018; nothing here reads the implementation.
import { cli, type Fixture, factoryScript, repo, SPEC } from '../SPEC-018/support.ts';

export type { Fixture };

/** docs/contracts.md: the checkpoint the factory publishes for the fixture spec. */
export const CHECKPOINT = `docs/checkpoints/${SPEC}.json`;
export const CHECKPOINT_DIR = 'docs/checkpoints';
/** Contracts and interfaces: required fields in output order. */
export const FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
/** Dummy free text placed in ledger notes; it must never reach context or the checkpoint. */
export const SENTINEL = 'SENTINEL-notes-4b7e-do-not-leak';

export interface Raw {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `node scripts/factory.ts <args>` and keeps stdout and stderr byte for byte. */
export function raw(
  cwd: string,
  env: Record<string, string>,
  args: string[],
  input = '',
): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd,
      env,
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
    child.once('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end(input);
  });
}

/** Signs a fresh challenge and runs approve, returning its outcome (docs/workflow.md). */
export async function tryApprove(fx: Fixture): Promise<Raw> {
  const challenge = await cli(fx, ['challenge', SPEC]);
  expect(challenge.code, challenge.stderr).toBe(0);
  const bytes = Buffer.from(challenge.stdout);
  const token = `${bytes.toString('base64url')}.${sign(null, bytes, fx.signer).toString('base64url')}`;
  return raw(fx.dir, fx.env, ['approve', SPEC], `${token}\n`);
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export type Projection = Record<(typeof FIELDS)[number], unknown>;

/**
 * The expected snapshot, computed independently from the ledger bytes: the last event's spec,
 * issue, target state and ts, the SHA-256 of the last line (the tip) and the latest round.
 */
export function project(ledger: string): Projection {
  const lines = ledger.split('\n').filter((line) => line !== '');
  const last = lines.at(-1);
  if (last === undefined) throw new Error('acceptance fixture: empty ledger');
  const event = JSON.parse(last) as Record<string, unknown>;
  const rounds = lines
    .map((line) => (JSON.parse(line) as { round?: unknown }).round)
    .filter((round): round is number => typeof round === 'number');
  return {
    schema: 'checkpoint.v1',
    spec: event.spec,
    issue: event.issue,
    state: event.to,
    tip: sha256(last),
    round: rounds.length > 0 ? Math.max(...rounds) : null,
    ts: event.ts,
  };
}

export async function ledgerText(root: string): Promise<string> {
  return readFile(join(root, `docs/ledger/${SPEC}.jsonl`), 'utf8');
}

/** The canonical compact output for the requested fields: one JSON object and LF. */
export function expectedLine(projection: Projection, fields: readonly string[] = FIELDS): string {
  const picked: Record<string, unknown> = {};
  for (const field of FIELDS) if (fields.includes(field)) picked[field] = projection[field];
  return `${JSON.stringify(picked)}\n`;
}

type Schema = {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  format?: string;
  oneOf?: Schema[];
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean;
};

const DATE_TIME = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function problems(value: unknown, schema: Schema, at: string): string[] {
  const found: string[] = [];
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((option) => problems(value, option, at).length === 0);
    if (matches.length !== 1) found.push(`${at} matches ${matches.length} oneOf branches`);
  }
  if ('const' in schema && value !== schema.const) found.push(`${at} is not the const`);
  if (schema.enum && !schema.enum.includes(value)) found.push(`${at} is not in the enum`);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    const ok = types.includes(actual) || (actual === 'integer' && types.includes('number'));
    if (!ok) found.push(`${at} has type ${actual}`);
  }
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value))
      found.push(`${at} fails the pattern`);
    if (
      schema.format === 'date-time' &&
      (!DATE_TIME.test(value) || Number.isNaN(Date.parse(value)))
    )
      found.push(`${at} is not a date-time`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum)
    found.push(`${at} is below the minimum`);
  if (typeOf(value) === 'object') {
    const object = value as Record<string, unknown>;
    for (const key of schema.required ?? [])
      if (!(key in object)) found.push(`${at}/${key} is missing`);
    for (const [key, child] of Object.entries(object)) {
      const sub = schema.properties?.[key];
      if (sub) found.push(...problems(child, sub, `${at}/${key}`));
      else if (schema.additionalProperties === false) found.push(`${at}/${key} is not allowed`);
    }
  }
  return found;
}

/** Validates a document against schemas/checkpoint.v1.json, read from the repository. */
export async function schemaProblems(document: unknown): Promise<string[]> {
  const schema = JSON.parse(
    await readFile(join(repo, 'schemas/checkpoint.v1.json'), 'utf8'),
  ) as Schema;
  return problems(document, schema, '');
}

/**
 * Asserts that the root holds exactly one checkpoint, that it is a regular, schema-valid file with
 * fields in canonical order, and that it equals the projection of the root's verified ledger.
 */
export async function expectCurrentCheckpoint(root: string): Promise<Projection> {
  const expected = project(await ledgerText(root));
  expect(await readdir(join(root, CHECKPOINT_DIR))).toEqual([`${SPEC}.json`]);
  expect((await lstat(join(root, CHECKPOINT))).isFile()).toBe(true);
  const document = JSON.parse(await readFile(join(root, CHECKPOINT), 'utf8')) as Record<
    string,
    unknown
  >;
  expect(await schemaProblems(document)).toEqual([]);
  expect(Object.keys(document)).toEqual([...FIELDS]);
  expect(document).toEqual(expected);
  return expected;
}

/** Every file under the root except .git, as hex bytes; symbolic links map to their target. */
export async function tree(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (directory === root && entry.name === '.git') continue;
      const path = join(directory, entry.name);
      const key = path.slice(root.length + 1);
      if (entry.isSymbolicLink()) files[key] = 'symlink';
      else if (entry.isDirectory()) await visit(path);
      else files[key] = (await readFile(path)).toString('hex');
    }
  }
  await visit(root);
  return files;
}
