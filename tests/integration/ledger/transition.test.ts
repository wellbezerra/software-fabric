import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { transition, verify } from '../../../src/ledger/index.ts';

const spec = 'SPEC-008';
const issue = 11;
const deviations = [{ path: 'src/other.ts', reason: 'Shared behavior' }];
let cwd: string;
let ledger: string;
let prev: string | null;

function git(...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function step(request: Omit<Parameters<typeof transition>[1], 'spec' | 'issue' | 'prev'>) {
  const event = transition(cwd, { spec, issue, prev, ...request });
  const line = readFileSync(ledger, 'utf8').trimEnd().split('\n').at(-1) ?? '';
  prev = createHash('sha256').update(line).digest('hex');
  return event;
}

function resultBase(head_sha: string) {
  return {
    schema: 'result.v1',
    spec,
    head_sha,
    tool: 'example-tool',
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1,
  };
}

function implementation(head: string) {
  return {
    ...resultBase(head),
    role: 'implementer',
    model: 'example-implementer',
    status: 'READY',
    files: [],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations,
  };
}

function validation(head: string) {
  return {
    ...resultBase(head),
    role: 'validator',
    model: 'example-validator',
    verdict: 'VALIDATED',
    criteria: Array.from({ length: 8 }, (_, i) => ({
      id: `AC${i + 1}`,
      status: 'pass',
      duration_ms: 1,
    })),
  };
}

function commitFixture(message: string) {
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', message);
  return git('rev-parse', 'HEAD');
}

function checkout(fast: number, full: number) {
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { 'gate:fast': `exit ${fast}`, 'gate:full': `exit ${full}` } }),
  );
  git('init', '-q', '-b', 'fixture');
  git('add', 'package.json', 'factory.yaml', 'docs/specs', '.gitignore');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    'commit',
    '-qm',
    'fixture',
  );
  return git('rev-parse', 'HEAD');
}

function startImplementation() {
  step({ to: 'draft' });
  step({ to: 'approved', internal: true });
  step({ to: 'implementing' });
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'sf-ledger-transition-'));
  ledger = join(cwd, 'docs', 'ledger', `${spec}.jsonl`);
  prev = null;
  mkdirSync(join(cwd, 'docs', 'specs'), { recursive: true });
  const fixture = 'SPEC-008-ledger-v1.md';
  writeFileSync(
    join(cwd, 'docs', 'specs', fixture),
    readFileSync(new URL(`../../../docs/specs/${fixture}`, import.meta.url)),
  );
  writeFileSync(join(cwd, '.gitignore'), '/docs/ledger/\n/docs/checkpoints/\n');
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
});

afterEach(() => {
  rmSync(cwd, { force: true, recursive: true });
});

it('refuses a stale approval and preserves the winning append', () => {
  step({ to: 'draft' });
  const stale = { spec, issue, prev, to: 'approved', internal: true } as const;
  step({ to: 'approved', internal: true });
  const approved = readFileSync(ledger);
  expect(() => transition(cwd, stale)).toThrow();
  expect(readFileSync(ledger)).toEqual(approved);
});

it('uses the actual fast gate exit and tested commit when an agent claims success', () => {
  const sha = checkout(1, 0);
  startImplementation();
  const blocked = step({ to: 'validating', result: implementation(sha) });
  expect(blocked).toMatchObject({
    to: 'blocked',
    sha,
    gate: 'gate:fast',
    exit_code: 1,
    deviations,
  });
  expect(verify(cwd, spec).at(-1)).toEqual(blocked);
});

it('persists deviations before opening a full validation round for the same commit', () => {
  const sha = checkout(0, 0);
  startImplementation();
  const validating = step({ to: 'validating', result: implementation(sha) });
  expect(verify(cwd, spec).at(-1)).toEqual(validating);
  expect(validating).toMatchObject({
    to: 'validating',
    sha,
    gate: 'gate:fast',
    exit_code: 0,
    deviations,
  });
  const reviewing = step({
    to: 'reviewing',
    round: 1,
    result: validation(sha),
  });
  expect(reviewing).toMatchObject({
    to: 'reviewing',
    sha,
    gate: 'gate:full',
    exit_code: 0,
    round: 1,
  });
  expect(verify(cwd, spec).at(-1)).toEqual(reviewing);
});

it('records a failed full gate and requires a corrected commit for the next round', () => {
  const sha = checkout(0, 1);
  startImplementation();
  step({ to: 'validating', result: implementation(sha) });
  const failed = step({
    to: 'reviewing',
    round: 1,
    failure: 'implementation',
    result: validation(sha),
  });
  expect(failed).toMatchObject({ to: 'blocked', sha, gate: 'gate:full', exit_code: 1, round: 1 });
  step({ to: 'implementing', failure: 'implementation' });
  expect(() => step({ to: 'validating', result: implementation(sha) })).toThrow();

  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { 'gate:fast': 'exit 0', 'gate:full': 'exit 0' } }),
  );
  git('add', 'package.json');
  const corrected = commitFixture('correct gate');
  step({ to: 'validating', result: implementation(corrected) });
  expect(() => step({ to: 'reviewing', round: 1, result: validation(corrected) })).toThrow();
  const passed = step({ to: 'reviewing', round: 2, result: validation(corrected) });
  expect(passed).toMatchObject({
    to: 'reviewing',
    sha: corrected,
    gate: 'gate:full',
    exit_code: 0,
    round: 2,
  });
  const fullRuns = verify(cwd, spec).filter((event) => event.gate === 'gate:full');
  expect(fullRuns.map((event) => [event.round, event.exit_code])).toEqual([
    [1, 1],
    [2, 0],
  ]);
});

it('records and replays the exact acceptance-only validation commit', () => {
  const base = checkout(0, 0);
  startImplementation();
  step({ to: 'validating', result: implementation(base) });
  const directory = `tests/acceptance/${spec}`;
  mkdirSync(join(cwd, directory), { recursive: true });
  writeFileSync(join(cwd, directory, 'proof.ts'), 'export {};\n');
  git('add', directory);
  const accepted = commitFixture('add acceptance proof');
  const reviewing = step({ to: 'reviewing', result: validation(accepted) });
  expect(reviewing).toMatchObject({ to: 'reviewing', sha: accepted, round: 1 });
  expect(verify(cwd, spec).at(-1)).toEqual(reviewing);

  writeFileSync(join(cwd, 'outside.ts'), 'export {};\n');
  git('add', 'outside.ts');
  const mixed = commitFixture('change outside the acceptance directory');
  const bytes = readFileSync(ledger, 'utf8');
  writeFileSync(
    ledger,
    bytes.replace(JSON.stringify(reviewing), JSON.stringify({ ...reviewing, sha: mixed })),
  );
  expect(() => verify(cwd, spec)).toThrow('invalid full gate evidence');
});

it('refuses a validator branch that changes an outside path and then reverts it', () => {
  const base = checkout(0, 0);
  startImplementation();
  step({ to: 'validating', result: implementation(base) });
  writeFileSync(join(cwd, 'outside.ts'), 'export {};\n');
  git('add', 'outside.ts');
  commitFixture('change outside the acceptance directory');
  git('rm', 'outside.ts');
  const directory = `tests/acceptance/${spec}`;
  mkdirSync(join(cwd, directory), { recursive: true });
  writeFileSync(join(cwd, directory, 'proof.ts'), 'export {};\n');
  git('add', directory);
  const sha = commitFixture('revert outside changes and add acceptance proof');
  const bytes = readFileSync(ledger);
  expect(() => step({ to: 'reviewing', result: validation(sha) })).toThrow(
    'validation HEAD changed',
  );
  expect(readFileSync(ledger)).toEqual(bytes);
});

it('refuses a merge that only introduces an acceptance proof', () => {
  const base = checkout(0, 0);
  startImplementation();
  step({ to: 'validating', result: implementation(base) });
  const directory = `tests/acceptance/${spec}`;
  git('switch', '-qc', 'proof');
  mkdirSync(join(cwd, directory), { recursive: true });
  writeFileSync(join(cwd, directory, 'proof.ts'), 'export {};\n');
  git('add', directory);
  commitFixture('add acceptance proof');
  git('switch', '-q', 'fixture');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    'merge',
    '--no-ff',
    '-qm',
    'merge proof',
    'proof',
  );
  const sha = git('rev-parse', 'HEAD');
  const bytes = readFileSync(ledger);
  expect(() => step({ to: 'reviewing', result: validation(sha) })).toThrow(
    'validation HEAD changed',
  );
  expect(readFileSync(ledger)).toEqual(bytes);
});
