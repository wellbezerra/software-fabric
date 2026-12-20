// AC1: after every appended batch, one schema-valid checkpoint matches the verified final tip and
// the status of the ledger, including a two-event recovery batch.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  CHECKPOINT,
  canonical,
  cleanup,
  cli,
  cliAt,
  drive,
  FIELDS,
  type Fixture,
  fixture,
  LEDGER,
  launchers,
  ledgerLines,
  project,
  read,
  SPEC,
  schemaErrors,
  worktreeOf,
} from './support.ts';

afterEach(cleanup);

/** The checkpoint of `root` equals the independent projection of its ledger. */
async function expectSnapshot(root: string, ledger?: string, checkpoint?: Buffer | null) {
  const text = ledger ?? (await readFile(join(root, LEDGER), 'utf8'));
  const bytes = checkpoint === undefined ? await read(join(root, CHECKPOINT)) : checkpoint;
  expect(bytes, `checkpoint missing in ${root}`).not.toBeNull();
  const parsed = JSON.parse((bytes as Buffer).toString('utf8')) as Record<string, unknown>;
  expect(await schemaErrors(parsed)).toBe('');
  expect(Object.keys(parsed)).toEqual([...FIELDS]);
  expect(JSON.stringify(parsed)).toBe(canonical(project(text)));
  // Exactly one checkpoint file, named after the spec.
  expect(await readdir(join(root, 'docs/checkpoints'))).toEqual([`${SPEC}.json`]);
  return ledgerLines(text).length;
}

/** The status command reports the same spec, issue, state, tip and round. */
async function expectStatus(fx: Fixture, root: string) {
  const status = await cliAt(root, fx.env, ['status', SPEC]);
  expect(status.code).toBe(0);
  const reported = JSON.parse(status.stdout) as Record<string, unknown>;
  const cp = JSON.parse(((await read(join(root, CHECKPOINT))) as Buffer).toString('utf8'));
  for (const field of ['spec', 'issue', 'state', 'tip', 'round'])
    expect(cp[field], field).toEqual(reported[field]);
}

describe('AC1 latest verified snapshot', () => {
  it('publishes the projection of the final tip after every batch, recovery included', async () => {
    const fx = await fixture();
    const seen = new Set<number>();
    // Draft from `new`, then approval, both in the main checkout.
    seen.add(await expectSnapshot(fx.dir));
    await expectStatus(fx, fx.dir);
    expect(project(await readFile(join(fx.dir, LEDGER), 'utf8')).round).toBeNull();
    await approve(fx);
    seen.add(await expectSnapshot(fx.dir));
    await expectStatus(fx, fx.dir);

    // Implementer, then a rejected validation that blocks the spec.
    const first = launchers((role) => (role === 'validator' ? { verdict: 'REJECTED' } : {}));
    const blocked = await drive(fx, [SPEC], first.launcher);
    expect(blocked.exitCode).toBe(1);
    const wt = worktreeOf(fx);
    for (const s of first.sessions) seen.add(await expectSnapshot(wt, s.ledger, s.checkpoint));
    seen.add(await expectSnapshot(wt));
    expect(project(await readFile(join(wt, LEDGER), 'utf8')).state).toBe('blocked');
    await expectStatus(fx, wt);

    // Implementation recovery: one locked write of two events, then the loop to merged.
    const before = ledgerLines(await readFile(join(wt, LEDGER), 'utf8')).length;
    const second = launchers((role) => (role === 'implementer' ? { commit: true } : {}));
    const merged = await drive(fx, [SPEC, '--recover', 'implementation'], second.launcher);
    expect(merged.exitCode, merged.stderr).toBe(0);
    for (const s of second.sessions) seen.add(await expectSnapshot(wt, s.ledger, s.checkpoint));
    const total = await expectSnapshot(wt);
    seen.add(total);
    await expectStatus(fx, wt);

    const text = await readFile(join(wt, LEDGER), 'utf8');
    const events = ledgerLines(text).map((line) => JSON.parse(line) as Record<string, unknown>);
    const recovery = events.findIndex((e) => e.from === 'blocked' && e.to === 'implementing');
    expect(recovery).toBe(before);
    expect(events[recovery + 1]).toMatchObject({
      from: 'implementing',
      to: 'validating',
      round: 2,
    });
    // The session after the recovery batch saw the final event of the batch, never the first one.
    const validator = second.sessions.find((s) => s.role === 'validator');
    expect(validator).toBeDefined();
    const atValidator = JSON.parse(String(validator?.checkpoint ?? 'null'));
    expect(atValidator).toMatchObject({ state: 'validating', round: 2 });
    expect(seen.has(recovery + 1)).toBe(false);
    expect(seen.has(recovery + 2)).toBe(true);
    expect(project(text)).toMatchObject({ state: 'merged', round: 2, issue: 77, spec: SPEC });

    // The main checkout's ledger and checkpoint are untouched by drive.
    expect((await cli(fx, ['status', SPEC])).stdout).toContain('"approved"');
  });
});
