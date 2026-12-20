import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHECKPOINT,
  cleanup,
  context,
  git,
  LEDGER,
  ledgerBytes,
  line,
  project,
  readCheckpoint,
  SENTINEL,
  sentinelFixture,
  tree,
} from './support.ts';

describe('SPEC-040 AC3: missing or untrusted state', () => {
  afterEach(cleanup);

  it('AC3: missing, stale, malformed and forged checkpoints yield the canonical projection of valid history without writing', async () => {
    const fx = await sentinelFixture();
    const expected = project(await ledgerBytes(fx.dir));
    const current = await readCheckpoint(fx.dir);
    expect(current).toBeDefined();
    // A factory checkpoint of an earlier state: the draft snapshot committed by the fixture.
    const stale = await git(fx.dir, 'show', `HEAD:${CHECKPOINT}`);
    expect(JSON.parse(stale)).toMatchObject({ state: 'draft' });
    expect(JSON.parse(stale)).not.toEqual(expected);

    const cases: Array<[string, string | undefined]> = [
      ['missing', undefined],
      ['stale', `${stale}\n`],
      ['malformed', '{"schema":"checkpoint.v1","spec":'],
      ['not an object', '[]\n'],
      ['extra free text', `${JSON.stringify({ ...expected, notes: SENTINEL })}\n`],
      [
        'forged',
        `${JSON.stringify({ ...expected, state: 'merged', tip: 'f'.repeat(64), round: 7 })}\n`,
      ],
      ['forged same tip', `${JSON.stringify({ ...expected, state: 'awaiting_merge' })}\n`],
    ];
    for (const [name, content] of cases) {
      const path = join(fx.dir, CHECKPOINT);
      if (content === undefined) await rm(path, { force: true });
      else await writeFile(path, content);
      const before = await tree(fx.dir);
      for (const fields of [[], ['--fields', 'state,tip,round']]) {
        const out = await context(fx, ['SPEC-018', ...fields]);
        expect(out.code, `${name}: ${out.stderr}`).toBe(0);
        expect(out.stdout, name).toBe(
          line(expected, fields.length === 0 ? undefined : ['state', 'tip', 'round']),
        );
        expect(out.stdout, name).not.toContain(SENTINEL);
      }
      expect(await tree(fx.dir), `${name}: read-only`).toBe(before);
      if (content === undefined) expect(await readCheckpoint(fx.dir), name).toBeUndefined();
    }
  }, 10_000);

  it('AC3: corrupt history fails without emitting any context, even next to a matching checkpoint', async () => {
    const fx = await sentinelFixture();
    const good = await ledgerBytes(fx.dir);
    const lines = good.toString('utf8').split('\n');
    expect(lines.filter((text) => text !== '').length).toBeGreaterThan(2);

    // An edited earlier event (its timestamp): the last line and the checkpoint tip still match,
    // but the next event's link no longer does.
    const edited = [...lines];
    edited[1] = (edited[1] as string).replace(/"ts":"[^"]+"/, '"ts":"2000-01-01T00:00:00.000Z"');
    expect(edited[1]).not.toBe(lines[1]);
    // A truncated final event.
    const truncated = `${good.toString('utf8')}{"schema":"ledger-event.v1","ts":`;
    // A broken link: the last event's prev points nowhere.
    const relinked = [...lines];
    const lastIndex = relinked.length - (relinked.at(-1) === '' ? 2 : 1);
    relinked[lastIndex] = (relinked[lastIndex] as string).replace(
      /"prev":"[0-9a-f]{64}"/,
      `"prev":"${'0'.repeat(64)}"`,
    );
    expect(relinked[lastIndex]).not.toBe(lines[lastIndex]);

    for (const [name, bytes] of [
      ['edited event', edited.join('\n')],
      ['truncated event', truncated],
      ['broken link', relinked.join('\n')],
    ] as const) {
      await writeFile(join(fx.dir, LEDGER), bytes);
      const before = await tree(fx.dir);
      for (const fields of [[], ['--fields', 'state']]) {
        const out = await context(fx, ['SPEC-018', ...fields]);
        expect(out.code, name).toBe(1);
        expect(out.stdout, name).toBe('');
        expect(out.stderr.trim(), name).not.toBe('');
      }
      expect(await tree(fx.dir), `${name}: read-only`).toBe(before);
    }
  }, 10_000);
});
