import { spawn } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { lstat, readdir, readFile, readlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { expect } from 'vitest';
import { factoryScript, git, repo } from '../SPEC-018/support.ts';
import {
  commitFiles,
  events,
  type Fixture,
  LEDGER,
  ledgerBytes,
  nextPacket,
  openFixture,
  type Packet,
  readyBody,
  run,
  SPEC,
  submit,
  writeResult,
} from '../SPEC-029/support.ts';

// Reused harness (SPEC-029 on SPEC-018): isolated Git fixtures, signed approval, fake gates.
export * from '../SPEC-029/support.ts';
export { factoryScript, git, repo };

/** docs/contracts.md: the checkpoint lives next to the ledger, docs/checkpoints/SPEC-NNN.json. */
export const CHECKPOINT = `docs/checkpoints/${SPEC}.json`;
export const FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
export type Field = (typeof FIELDS)[number];
export type Projection = Record<Field, unknown>;

/** A sentinel that must never leave the ledger through context or the checkpoint. */
export const SENTINEL = 'SENTINEL-free-text-7f3c-do-not-project';

export interface Raw {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `node scripts/factory.ts <args>` in `cwd` and keeps the streams byte-exact. */
export function raw(
  cwd: string,
  env: Record<string, string>,
  args: string[],
  script: string = factoryScript,
  stdin = '',
): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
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
    child.stdin.end(stdin);
  });
}

export function context(fx: Fixture, args: string[] = [], root: string = fx.dir): Promise<Raw> {
  return raw(root, fx.env, ['context', ...args]);
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * The independent projection of a ledger (spec Domain rules): spec, issue and state of the last
 * event, tip as the SHA-256 of the last line (the `prev` link of the next event), the latest round
 * or null, and the last event's ts.
 */
export function project(bytes: Buffer | string): Projection {
  const lines = bytes
    .toString()
    .split('\n')
    .filter((line) => line !== '');
  const last = lines.at(-1);
  if (last === undefined) throw new Error('acceptance fixture: empty ledger');
  const list = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  const final = list.at(-1) as Record<string, unknown>;
  let round: number | null = null;
  for (const event of list) if (typeof event.round === 'number') round = event.round;
  return {
    schema: 'checkpoint.v1',
    spec: final.spec,
    issue: final.issue,
    state: final.to,
    tip: sha256(last),
    round,
    ts: final.ts,
  };
}

/** The canonical context line for a projection and a field selection. */
export function line(projection: Projection, fields: readonly Field[] = FIELDS): string {
  const out: Record<string, unknown> = {};
  for (const field of FIELDS) if (fields.includes(field)) out[field] = projection[field];
  return `${JSON.stringify(out)}\n`;
}

const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;
let validator: ((data: unknown) => boolean) | undefined;

/** Validates a document against schemas/checkpoint.v1.json with Ajv (JSON Schema 2020-12). */
export async function schemaValid(document: unknown): Promise<boolean> {
  if (!validator) {
    const schema = JSON.parse(await readFile(join(repo, 'schemas/checkpoint.v1.json'), 'utf8'));
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    addFormats(ajv);
    validator = ajv.compile(schema);
  }
  return validator(document);
}

export async function readCheckpoint(root: string): Promise<Buffer | undefined> {
  return readFile(join(root, CHECKPOINT)).catch(() => undefined);
}

/** Every entry under `root` except .git, with its kind and content digest (or link target). */
export async function tree(root: string): Promise<string> {
  const entries: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const name of (await readdir(dir)).sort()) {
      if (rel === '' && name === '.git') continue;
      const path = join(dir, name);
      const relPath = rel === '' ? name : `${rel}/${name}`;
      const info = await lstat(path);
      if (info.isSymbolicLink()) entries.push(`L ${relPath} -> ${await readlink(path)}`);
      else if (info.isDirectory()) {
        entries.push(`D ${relPath}`);
        await walk(path, relPath);
      } else entries.push(`F ${relPath} ${sha256((await readFile(path)).toString('base64'))}`);
    }
  };
  await walk(root, '');
  return entries.join('\n');
}

/** Spec, issue, state, tip and round reported by `factory status` (docs/workflow.md). */
export async function status(fx: Fixture, root: string = fx.dir): Promise<Record<string, unknown>> {
  const out = await run(fx, ['status', SPEC], {}, root);
  expect(out.code, out.stderr).toBe(0);
  return JSON.parse(out.stdout) as Record<string, unknown>;
}

/** Asserts the checkpoint of `root` is schema-valid and equals the ledger and status projections. */
export async function expectCurrentCheckpoint(fx: Fixture, root: string = fx.dir) {
  const bytes = await readCheckpoint(root);
  expect(bytes, 'checkpoint file exists').toBeDefined();
  const document = JSON.parse((bytes as Buffer).toString('utf8')) as Projection;
  expect(await schemaValid(document)).toBe(true);
  expect(Object.keys(document)).toEqual([...FIELDS]);
  const expected = project(await ledgerBytes(root));
  expect(document).toEqual(expected);
  const reported = await status(fx, root);
  for (const field of ['spec', 'issue', 'state', 'tip', 'round'] as const)
    expect(document[field], field).toEqual(reported[field]);
  // One checkpoint: no temporary file is left next to it.
  expect(await readdir(join(root, 'docs/checkpoints'))).toEqual([`${SPEC}.json`]);
  return document;
}

/** Signs the current challenge and pipes the token to `approve`, returning the raw outcome. */
export async function approveWith(fx: Fixture, token?: string): Promise<Raw & { token: string }> {
  let used = token;
  if (used === undefined) {
    const challenge = await run(fx, ['challenge', SPEC]);
    expect(challenge.code, challenge.stderr).toBe(0);
    const bytes = Buffer.from(challenge.stdout);
    used = `${bytes.toString('base64url')}.${sign(null, bytes, fx.signer).toString('base64url')}`;
  }
  const out = await raw(fx.dir, fx.env, ['approve', SPEC], factoryScript, `${used}\n`);
  return { ...out, token: used };
}

/** Implementer round with a READY result whose notes carry the sentinel. */
export async function implementerWithNotes(fx: Fixture, notes: string = SENTINEL) {
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  await writeResult(fx.dir, issued.packet as Packet, { ...readyBody, notes });
  return { packet: issued.packet as Packet, submitted: await submit(fx) };
}

/** An approved fixture whose ledger reached validating with the sentinel in its notes. */
export async function sentinelFixture(): Promise<Fixture> {
  const fx = await openFixture();
  const { submitted } = await implementerWithNotes(fx);
  expect(submitted.code, submitted.stderr).toBe(0);
  expect((await ledgerBytes(fx.dir)).toString('utf8')).toContain(SENTINEL);
  expect((await events(fx.dir)).at(-1)).toMatchObject({ to: 'validating' });
  return fx;
}

export async function setArmed(fx: Fixture, armed: boolean): Promise<void> {
  const path = join(fx.dir, 'factory.yaml');
  const text = await readFile(path, 'utf8');
  await writeFile(path, text.replace(/^armed: (true|false)$/m, `armed: ${armed}`));
}

export { commitFiles, LEDGER };
