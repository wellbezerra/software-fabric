import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approve,
  CHECKPOINT,
  type Fixture,
  factory,
  LEDGER,
  makeFixture,
  newSpec,
  SPEC,
  statusOf,
} from './support.ts';

describe('AC4: safe writes', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = makeFixture(true);
    const created = newSpec(fx);
    expect(created.status, created.stderr).toBe(0);
  });

  afterEach(() => {
    if (existsSync(join(fx.root, 'docs/checkpoints'))) {
      chmodSync(join(fx.root, 'docs/checkpoints'), 0o755);
    }
    fx.cleanup();
  });

  it('a rejected transition changes neither the ledger nor the checkpoint', () => {
    const ledgerBefore = readFileSync(join(fx.root, LEDGER));
    const checkpointBefore = readFileSync(join(fx.root, CHECKPOINT));

    // A token with the right shape but a wrong signature is a rejected transition.
    const forged = factory(fx, ['approve', SPEC], 'eyJ4IjoxfQ.AAAA\n');
    expect(forged.status).not.toBe(0);
    expect(forged.stderr.trim().length).toBeGreaterThan(0);

    expect(readFileSync(join(fx.root, LEDGER))).toEqual(ledgerBefore);
    expect(readFileSync(join(fx.root, CHECKPOINT))).toEqual(checkpointBefore);
  });

  it('an unsafe symbolic link on the checkpoint path is refused before append', () => {
    const externalDir = join(fx.root, '..');
    const target = join(externalDir, `${fx.root.split('/').pop()}-external-target.json`);
    writeFileSync(target, 'external-original\n');
    rmSync(join(fx.root, CHECKPOINT));
    symlinkSync(target, join(fx.root, CHECKPOINT));
    const ledgerBefore = readFileSync(join(fx.root, LEDGER));

    const run = approve(fx);
    expect(run.status).not.toBe(0);
    expect(run.stderr.trim().length).toBeGreaterThan(0);

    expect(readFileSync(join(fx.root, LEDGER))).toEqual(ledgerBefore);
    expect(readFileSync(target, 'utf8')).toBe('external-original\n');
    rmSync(target, { force: true });
  });

  it('a replacement failure after append keeps one verified append and recoverable context', () => {
    const before = statusOf(fx);
    // Making the checkpoint directory read-only makes the atomic replacement fail after the ledger append.
    chmodSync(join(fx.root, 'docs/checkpoints'), 0o555);
    const checkpointBefore = readFileSync(join(fx.root, CHECKPOINT));
    const linesBefore = readFileSync(join(fx.root, LEDGER), 'utf8').trimEnd().split('\n').length;

    const run = approve(fx);
    const after = statusOf(fx);
    const linesAfter = readFileSync(join(fx.root, LEDGER), 'utf8').trimEnd().split('\n').length;

    expect(after.state).toBe('approved');
    expect(after.tip).not.toBe(before.tip);
    expect(linesAfter).toBe(linesBefore + 1);

    // The error names the committed tip and the checkpoint failure.
    expect(run.stdout + run.stderr).toContain(after.tip);
    expect(run.stderr.trim().length).toBeGreaterThan(0);

    // The ledger verifies, the stale checkpoint is untouched, and context still reports the new tip.
    expect(factory(fx, ['ledger', 'verify', SPEC]).status).toBe(0);
    expect(readFileSync(join(fx.root, CHECKPOINT))).toEqual(checkpointBefore);
    const context = factory(fx, ['context', SPEC, '--fields', 'state,tip']);
    expect(context.status, context.stderr).toBe(0);
    expect(JSON.parse(context.stdout)).toEqual({ state: 'approved', tip: after.tip });
  });
});
