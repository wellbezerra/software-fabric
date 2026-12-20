import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, type Fixture, fixture, SPEC } from '../SPEC-018/support.ts';
import {
  CHECKPOINT,
  expectCurrentCheckpoint,
  expectedLine,
  ledgerText,
  project,
  raw,
  tree,
  tryApprove,
} from './support.ts';

const LEDGER = `docs/ledger/${SPEC}.jsonl`;

/** A fixture with a two-event history; returns the checkpoint bytes published at the draft. */
async function history(): Promise<{ fx: Fixture; stale: Buffer }> {
  const fx = await fixture();
  const stale = await readFile(join(fx.dir, CHECKPOINT));
  const approved = await tryApprove(fx);
  expect(approved.code, approved.stderr).toBe(0);
  await expectCurrentCheckpoint(fx.dir);
  expect((await readFile(join(fx.dir, CHECKPOINT))).equals(stale)).toBe(false);
  return { fx, stale };
}

describe('SPEC-019 AC3: missing or untrusted state', () => {
  afterEach(cleanup);

  it('AC3: missing, stale, malformed and forged checkpoints yield the canonical projection without writing', async () => {
    const { fx, stale } = await history();
    const expected = expectedLine(project(await ledgerText(fx.dir)));
    const forged = {
      schema: 'checkpoint.v1',
      spec: SPEC,
      issue: 22,
      state: 'merged',
      tip: 'f'.repeat(64),
      round: 3,
      ts: '2026-12-20T00:00:00.000Z',
    };
    const variants: [string, Buffer | null][] = [
      ['missing', null],
      ['stale', stale],
      ['malformed', Buffer.from('{"schema":"checkpoint.v1","state":')],
      ['forged', Buffer.from(`${JSON.stringify(forged)}\n`)],
    ];
    for (const [name, bytes] of variants) {
      const path = join(fx.dir, CHECKPOINT);
      if (bytes === null) await rm(path);
      else await writeFile(path, bytes);
      const before = await tree(fx.dir);
      const out = await raw(fx.dir, fx.env, ['context', SPEC]);
      expect(out.code, `${name}: ${out.stderr}`).toBe(0);
      expect(out.stdout, name).toBe(expected);
      expect(await tree(fx.dir), name).toEqual(before);
    }
  }, 10_000);

  it('AC3: corrupt history fails without emitting context, even beside a valid checkpoint', async () => {
    const { fx } = await history();
    const original = await ledgerText(fx.dir);
    const lines = original.split('\n').filter((line) => line !== '');
    const first = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    const corruptions: [string, string][] = [
      // Changing the first event breaks the SHA-256 link of the second.
      [
        'broken-link',
        `${[JSON.stringify({ ...first, ts: '2020-01-01T00:00:00.000Z' }), ...lines.slice(1)].join('\n')}\n`,
      ],
      ['truncated', `${original}{"schema":"ledger-event.v1","spec":`],
    ];
    for (const [name, text] of corruptions) {
      await writeFile(join(fx.dir, LEDGER), text);
      const before = await tree(fx.dir);
      for (const args of [[], ['--fields', 'state']]) {
        const out = await raw(fx.dir, fx.env, ['context', SPEC, ...args]);
        expect(out.code, name).toBe(1);
        expect(out.stdout, name).toBe('');
        expect(out.stderr.trim().length, name).toBeGreaterThan(0);
        expect(await tree(fx.dir), name).toEqual(before);
      }
    }
  }, 10_000);
});
