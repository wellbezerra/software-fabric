import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyRaiseToken, verifyToken } from '../../../src/approval/token.ts';
import {
  type BudgetReport,
  DEFAULT_CEILINGS,
  exhausted,
  exhaustedMessage,
  readUnmeasuredRunUsd,
} from '../../../src/budget/index.ts';

const pair = generateKeyPairSync('ed25519');
const valid = {
  schema: 'budget.v1',
  spec: 'SPEC-015',
  issue: 19,
  tip: 'a'.repeat(64),
  spend_usd: 6,
  ceiling_usd: 5,
  raise_usd: 3,
  nonce: 'b'.repeat(64),
  expires: 2000000000,
};

function token(value: unknown, key = pair.privateKey): string {
  const payload = Buffer.from(JSON.stringify(value));
  return `${payload.toString('base64url')}.${sign(null, payload, key).toString('base64url')}`;
}

function report(spend: number, ceiling: number): BudgetReport {
  return {
    spec: 'SPEC-015',
    kind: 'factory',
    risk: 'high',
    base_usd: ceiling,
    raises: [],
    raised_usd: 0,
    ceiling_usd: ceiling,
    spend_usd: spend,
    measured_usd: spend,
    estimated_usd: 0,
    estimated_runs: 0,
    unmeasured_run_usd: 1,
    unmeasured_runs: 0,
    unmeasured: [],
    remaining_usd: Math.max(0, ceiling - spend),
  };
}

it('keeps the built-in ceilings', () => {
  expect(DEFAULT_CEILINGS).toEqual({
    factory: { low: 5, medium: 10, high: 20 },
    product: { low: 3, medium: 6, high: 12 },
  });
});

it('treats spend at the ceiling as exhausted', () => {
  expect(exhausted(report(4.99, 5))).toBe(false);
  expect(exhausted(report(5, 5))).toBe(true);
  expect(exhaustedMessage(report(6, 5))).toContain('$6');
  expect(exhaustedMessage(report(6, 5))).toContain('$5');
});

it('verifies a signed budget.v1 token and nothing else', () => {
  const key = pair.publicKey;
  expect(verifyRaiseToken(token(valid), key)).toEqual(valid);
  const other = generateKeyPairSync('ed25519').privateKey;
  expect(() => verifyRaiseToken(token(valid, other), key)).toThrow(/invalid/);
  for (const bad of [
    { ...valid, schema: 'approval.v1' },
    { ...valid, raise_usd: 0 },
    { ...valid, raise_usd: -1 },
    { ...valid, ceiling_usd: 0 },
    { ...valid, spend_usd: -1 },
    { ...valid, tip: 'x' },
    { ...valid, nonce: 'short' },
    { ...valid, extra: 1 },
    { ...valid, expires: 1.5 },
  ])
    expect(() => verifyRaiseToken(token(bad), key)).toThrow(/invalid/);
  expect(() => verifyToken(token(valid), key)).toThrow(/invalid/);
});

describe('readUnmeasuredRunUsd', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  function config(text: string | null): string {
    const dir = mkdtempSync(join(tmpdir(), 'factory-unmeasured-'));
    dirs.push(dir);
    if (text !== null) writeFileSync(join(dir, 'factory.yaml'), text);
    return dir;
  }

  it('defaults to 1 without a file, a budget map or the key', () => {
    expect(readUnmeasuredRunUsd(config(null))).toBe(1);
    expect(readUnmeasuredRunUsd(config('armed: true\n'))).toBe(1);
    expect(readUnmeasuredRunUsd(config('budget: {}\n'))).toBe(1);
  });

  it('reads a configured non-negative number, zero included', () => {
    expect(readUnmeasuredRunUsd(config('budget:\n  unmeasured_run_usd: 2.5\n'))).toBe(2.5);
    expect(readUnmeasuredRunUsd(config('budget:\n  unmeasured_run_usd: 0\n'))).toBe(0);
  });

  it('refuses anything else', () => {
    for (const bad of ['-1', '"1"', 'null', '[1]'])
      expect(() => readUnmeasuredRunUsd(config(`budget:\n  unmeasured_run_usd: ${bad}\n`))).toThrow(
        /budget\.unmeasured_run_usd/,
      );
    expect(() => readUnmeasuredRunUsd(config('budget: 3\n'))).toThrow(/budget must be a mapping/);
  });
});
