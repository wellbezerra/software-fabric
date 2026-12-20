import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approve,
  CANONICAL_FIELDS,
  CHECKPOINT,
  type Fixture,
  factory,
  LEDGER,
  makeFixture,
  newSpec,
  SPEC,
  statusOf,
} from './support.ts';

interface Checkpoint {
  schema: string;
  spec: string;
  issue: number;
  state: string;
  tip: string;
  round: number | null;
  ts: string;
}

function readCheckpoint(fx: Fixture): Checkpoint {
  return JSON.parse(readFileSync(join(fx.root, CHECKPOINT), 'utf8'));
}

function lastLedgerEvent(fx: Fixture): { ts: string; to: string } {
  const lines = readFileSync(join(fx.root, LEDGER), 'utf8').trimEnd().split('\n');
  return JSON.parse(lines.at(-1) ?? '{}');
}

describe('AC1: latest verified snapshot', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = makeFixture(true);
  });

  afterEach(() => {
    fx.cleanup();
  });

  it('publishes one schema-valid checkpoint matching the verified tip after each batch', () => {
    const created = newSpec(fx);
    expect(created.status, created.stderr).toBe(0);

    const afterNew = readCheckpoint(fx);
    expect(Object.keys(afterNew)).toEqual(CANONICAL_FIELDS);
    expect(afterNew).toMatchObject({
      schema: 'checkpoint.v1',
      spec: SPEC,
      issue: 25,
      state: 'draft',
      round: null,
    });
    const statusAfterNew = statusOf(fx);
    expect(afterNew.tip).toBe(statusAfterNew.tip);
    expect(afterNew.state).toBe(statusAfterNew.state);
    expect(afterNew.ts).toBe(lastLedgerEvent(fx).ts);
    expect(factory(fx, ['validate', CHECKPOINT]).status).toBe(0);

    const approved = approve(fx);
    expect(approved.status, approved.stderr).toBe(0);

    const afterApprove = readCheckpoint(fx);
    expect(Object.keys(afterApprove)).toEqual(CANONICAL_FIELDS);
    expect(afterApprove).toMatchObject({
      schema: 'checkpoint.v1',
      spec: SPEC,
      issue: 25,
      state: 'approved',
      round: null,
    });
    const statusAfterApprove = statusOf(fx);
    expect(afterApprove.tip).toBe(statusAfterApprove.tip);
    expect(afterApprove.tip).not.toBe(afterNew.tip);
    expect(afterApprove.ts).toBe(lastLedgerEvent(fx).ts);
    expect(factory(fx, ['validate', CHECKPOINT]).status).toBe(0);
  });
});
