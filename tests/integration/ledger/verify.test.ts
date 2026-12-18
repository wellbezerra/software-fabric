import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const spec = 'SPEC-008';
const genesis = {
  schema: 'ledger-event.v1',
  ts: '2026-12-18T09:00:00Z',
  spec,
  issue: 11,
  from: null,
  to: 'draft',
  role: 'planner',
  model: 'example-model',
  tool: 'factory',
  verdict: null,
  notes: 'Revisão',
  prev: null,
};
const first = JSON.stringify(genesis);
const second = {
  ...genesis,
  from: 'draft',
  to: 'approved',
  prev: createHash('sha256').update(first).digest('hex'),
};

let cwd: string;
let ledger: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'sf-ledger-verify-'));
  mkdirSync(join(cwd, 'docs', 'ledger'), { recursive: true });
  mkdirSync(join(cwd, 'docs', 'specs'));
  const specFile = 'SPEC-008-ledger-v1.md';
  writeFileSync(
    join(cwd, 'docs', 'specs', specFile),
    readFileSync(join(root, 'docs', 'specs', specFile)),
  );
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: false\n');
  ledger = join(cwd, 'docs', 'ledger', `${spec}.jsonl`);
});

afterEach(() => {
  rmSync(cwd, { force: true, recursive: true });
});

function verify(...args: string[]) {
  return spawnSync(
    process.execPath,
    [join(root, 'scripts', 'factory.ts'), 'ledger', 'verify', ...args],
    {
      cwd,
      encoding: 'utf8',
    },
  );
}

it('verifies the exact UTF-8 chain while disarmed and prints nothing', () => {
  writeFileSync(ledger, `${first}\n${JSON.stringify(second)}\n`);
  const result = verify(spec);
  expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
});

it('reports the first broken link without modifying the ledger', () => {
  const corrupt = `${first} \n${JSON.stringify(second)}\n{\n`;
  writeFileSync(ledger, corrupt);
  const result = verify(spec);
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toMatch(/:2(?::|\b)|line 2\b/);
  expect(readFileSync(ledger, 'utf8')).toBe(corrupt);
});

it('distinguishes missing input from corrupt history', () => {
  expect(verify().status).toBe(2);
  expect(verify('../SPEC-008').status).toBe(2);
  expect(verify(spec).status).toBe(2);
});
