import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { contextCommand } from '../../../src/checkpoint/context.ts';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { generatedCheckpoint } from '../../../src/ledger/git.ts';
import { transition } from '../../../src/ledger/index.ts';

const spec = 'SPEC-008';
const issue = 11;
const schemas = loadSchemas(fileURLToPath(new URL('../../../schemas/', import.meta.url)));
let cwd: string;
let ledger: string;
let checkpoint: string;
let prev: string | null;

function tipOf(): string {
  const line = readFileSync(ledger, 'utf8').trimEnd().split('\n').at(-1) ?? '';
  return createHash('sha256').update(line).digest('hex');
}

function step(request: Parameters<typeof transition>[1] extends infer R ? Partial<R> : never) {
  const event = transition(cwd, { spec, issue, prev, to: 'draft', ...request });
  prev = tipOf();
  return event;
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'sf-checkpoint-'));
  ledger = join(cwd, 'docs', 'ledger', `${spec}.jsonl`);
  checkpoint = join(cwd, 'docs', 'checkpoints', `${spec}.json`);
  prev = null;
  mkdirSync(join(cwd, 'docs', 'specs'), { recursive: true });
  const fixture = 'SPEC-008-ledger-v1.md';
  writeFileSync(
    join(cwd, 'docs', 'specs', fixture),
    readFileSync(new URL(`../../../docs/specs/${fixture}`, import.meta.url)),
  );
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
});

afterEach(() => {
  rmSync(cwd, { force: true, recursive: true });
});

it('publishes a schema-valid checkpoint after each append', () => {
  const draft = step({ to: 'draft' });
  const first = JSON.parse(readFileSync(checkpoint, 'utf8'));
  expect(schemas.get('checkpoint.v1')?.(first)).toBe(true);
  expect(first).toEqual({
    schema: 'checkpoint.v1',
    spec,
    issue,
    state: 'draft',
    tip: prev,
    round: null,
    ts: draft.ts,
  });
  step({ to: 'approved', internal: true });
  expect(JSON.parse(readFileSync(checkpoint, 'utf8'))).toMatchObject({
    state: 'approved',
    tip: prev,
  });
});

it('emits selected fields in canonical order and never the notes', () => {
  step({ to: 'draft' });
  const all = JSON.parse(contextCommand(cwd, [spec]));
  expect(Object.keys(all)).toEqual(['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts']);
  expect(contextCommand(cwd, [spec, '--fields', 'tip,state'])).toBe(
    `{"state":"draft","tip":"${prev}"}\n`,
  );
});

it('derives the context from the ledger when the checkpoint is forged, without writing', () => {
  step({ to: 'draft' });
  const forged = '{"schema":"checkpoint.v1","state":"merged"}\n';
  writeFileSync(checkpoint, forged);
  expect(JSON.parse(contextCommand(cwd, [spec])).state).toBe('draft');
  expect(readFileSync(checkpoint, 'utf8')).toBe(forged);
});

it('refuses a corrupt ledger and an absent one with exit code 1', () => {
  expect(() => contextCommand(cwd, [spec])).toThrow(expect.objectContaining({ exitCode: 1 }));
  step({ to: 'draft' });
  writeFileSync(ledger, 'not json\n');
  expect(() => contextCommand(cwd, [spec])).toThrow(expect.objectContaining({ exitCode: 1 }));
});

it.each([
  [[]],
  [['SPEC-1']],
  [[spec, '--fields']],
  [[spec, '--fields', '']],
  [[spec, '--fields', 'tip,tip']],
  [[spec, '--fields', 'notes']],
  [[spec, '--fields', 'tip', 'extra']],
  [[spec, 'extra']],
])('rejects the arguments %j with exit code 2', (args) => {
  expect(() => contextCommand(cwd, args)).toThrow(expect.objectContaining({ exitCode: 2 }));
});

it('changes nothing when the checkpoint path is a symlink', () => {
  const outside = mkdtempSync(join(tmpdir(), 'sf-checkpoint-outside-'));
  try {
    mkdirSync(join(cwd, 'docs'), { recursive: true });
    symlinkSync(outside, join(cwd, 'docs', 'checkpoints'));
    expect(() => step({ to: 'draft' })).toThrow(/unsafe/);
    expect(() => readFileSync(ledger)).toThrow();
    expect(() => readFileSync(join(outside, `${spec}.json`))).toThrow();
  } finally {
    rmSync(outside, { force: true, recursive: true });
  }
});

it('keeps the append and reports the tip when publication fails', () => {
  mkdirSync(checkpoint, { recursive: true });
  expect(() => step({ to: 'draft' })).toThrow(/appended at tip [0-9a-f]{64}/);
  prev = tipOf();
  expect(JSON.parse(contextCommand(cwd, [spec])).tip).toBe(prev);
});

it('accepts only a checkpoint equal to the verified projection at the gate boundary', () => {
  step({ to: 'draft' });
  expect(generatedCheckpoint(cwd, spec)).toBe(true);
  const generated = readFileSync(checkpoint, 'utf8');
  writeFileSync(checkpoint, generated.replace('"draft"', '"merged"'));
  expect(generatedCheckpoint(cwd, spec)).toBe(false);
  writeFileSync(checkpoint, generated);
  expect(generatedCheckpoint(cwd, spec)).toBe(true);
});
