// AC3: a missing, stale, malformed or forged checkpoint never changes the answer, which is derived
// from the verified ledger without writing; corrupt history fails with no context at all.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  CHECKPOINT,
  canonical,
  cleanup,
  cli,
  type Fixture,
  fixture,
  LEDGER,
  ledgerLines,
  project,
  read,
  SENTINEL,
  SPEC,
  tree,
} from './support.ts';

afterEach(cleanup);

/** A two-event history and the checkpoint the draft event published. */
async function history(): Promise<{ fx: Fixture; draftCheckpoint: Buffer }> {
  const fx = await fixture();
  const draftCheckpoint = (await read(join(fx.dir, CHECKPOINT))) as Buffer;
  expect(draftCheckpoint).not.toBeNull();
  await approve(fx);
  return { fx, draftCheckpoint };
}

/** Context answers with the canonical projection and leaves every file as it was. */
async function expectCanonical(fx: Fixture) {
  const expected = canonical(project(await readFile(join(fx.dir, LEDGER), 'utf8')));
  const before = await tree(fx.dir);
  for (const args of [[], ['--fields', 'state,tip,round']]) {
    const run = await cli(fx, ['context', SPEC, ...args]);
    expect(run.code, run.stderr).toBe(0);
    const want =
      args.length === 0 ? expected : canonical(JSON.parse(expected), ['state', 'tip', 'round']);
    expect(run.stdout).toBe(`${want}\n`);
    expect(run.stdout).not.toContain(SENTINEL);
  }
  expect(await tree(fx.dir)).toEqual(before);
}

describe('AC3 missing or untrusted state', () => {
  it('derives the projection when the checkpoint is missing, without creating it', async () => {
    const { fx } = await history();
    await rm(join(fx.dir, CHECKPOINT));
    await expectCanonical(fx);
    expect(await read(join(fx.dir, CHECKPOINT))).toBeNull();
  });

  it('ignores a stale checkpoint from an earlier tip', async () => {
    const { fx, draftCheckpoint } = await history();
    await writeFile(join(fx.dir, CHECKPOINT), draftCheckpoint);
    expect(JSON.parse(draftCheckpoint.toString('utf8')).state).toBe('draft');
    await expectCanonical(fx);
    expect(await read(join(fx.dir, CHECKPOINT))).toEqual(draftCheckpoint);
  });

  it('ignores malformed checkpoints', async () => {
    const { fx } = await history();
    const expected = JSON.parse(canonical(project(await readFile(join(fx.dir, LEDGER), 'utf8'))));
    const variants = [
      'not json {',
      '',
      '[]',
      JSON.stringify({ ...expected, notes: SENTINEL }),
      JSON.stringify({ ...expected, schema: 'checkpoint.v2' }),
      JSON.stringify({ ...expected, round: 'one' }),
    ];
    for (const bytes of variants) {
      await writeFile(join(fx.dir, CHECKPOINT), bytes);
      await expectCanonical(fx);
      expect((await read(join(fx.dir, CHECKPOINT)))?.toString('utf8')).toBe(bytes);
    }
  });

  it('ignores schema-valid forged checkpoints', async () => {
    const { fx } = await history();
    const expected = JSON.parse(canonical(project(await readFile(join(fx.dir, LEDGER), 'utf8'))));
    const forgeries = [
      { ...expected, state: 'merged' },
      { ...expected, tip: 'a'.repeat(64), state: 'reviewing', round: 1 },
      { ...expected, issue: 999 },
      { ...expected, ts: '2030-01-01T00:00:00.000Z' },
    ];
    for (const forged of forgeries) {
      const bytes = `${JSON.stringify(forged)}\n`;
      await writeFile(join(fx.dir, CHECKPOINT), bytes);
      await expectCanonical(fx);
      expect((await read(join(fx.dir, CHECKPOINT)))?.toString('utf8')).toBe(bytes);
    }
  });

  it('fails on corrupt history without emitting context, even beside a valid checkpoint', async () => {
    const { fx } = await history();
    const path = join(fx.dir, LEDGER);
    const good = await readFile(path, 'utf8');
    const lines = ledgerLines(good);
    const first = JSON.parse(lines[0] as string) as Record<string, unknown>;
    const broken = [
      // The first event is rewritten, so the second event's link no longer matches.
      `${JSON.stringify({ ...first, notes: SENTINEL })}\n${lines[1]}\n`,
      // A truncated last line.
      `${lines[0]}\n${(lines[1] as string).slice(0, 40)}\n`,
      // An appended event whose link is wrong.
      `${good}${JSON.stringify({ ...first, from: 'approved', to: 'implementing', prev: 'b'.repeat(64) })}\n`,
    ];
    const checkpoint = await read(join(fx.dir, CHECKPOINT));
    expect(JSON.parse((checkpoint as Buffer).toString('utf8'))).toEqual(
      JSON.parse(canonical(project(good))),
    );
    for (const text of broken) {
      await writeFile(path, text);
      const before = await tree(fx.dir);
      for (const args of [[], ['--fields', 'state']]) {
        const run = await cli(fx, ['context', SPEC, ...args]);
        expect(run.code).toBe(1);
        expect(run.stdout).toBe('');
        expect(run.stderr.trim()).not.toBe('');
      }
      expect(await tree(fx.dir)).toEqual(before);
      expect(await read(join(fx.dir, CHECKPOINT))).toEqual(checkpoint);
    }
  });
});
