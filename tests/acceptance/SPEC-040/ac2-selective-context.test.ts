import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  context,
  FIELDS,
  type Field,
  ledgerBytes,
  line,
  project,
  readCheckpoint,
  SENTINEL,
  sentinelFixture,
  setArmed,
  tree,
} from './support.ts';

const SELECTIONS: Array<{ args: string[]; fields: readonly Field[] }> = [
  { args: [], fields: FIELDS },
  { args: ['--fields', 'state'], fields: ['state'] },
  { args: ['--fields', 'tip,state'], fields: ['state', 'tip'] },
  { args: ['--fields', 'ts,round,issue,spec'], fields: ['spec', 'issue', 'round', 'ts'] },
  { args: ['--fields', 'round'], fields: ['round'] },
  { args: ['--fields', [...FIELDS].reverse().join(',')], fields: FIELDS },
];

describe('SPEC-040 AC2: selective context', () => {
  afterEach(cleanup);

  it('AC2: context prints exactly the requested fields, never the notes sentinel, armed or disarmed, and writes nothing', async () => {
    const fx = await sentinelFixture();
    const expected = project(await ledgerBytes(fx.dir));
    // The published checkpoint excludes free text as well.
    expect((await readCheckpoint(fx.dir))?.toString('utf8')).not.toContain(SENTINEL);

    for (const armed of [true, false]) {
      await setArmed(fx, armed);
      const before = await tree(fx.dir);
      for (const selection of SELECTIONS) {
        const out = await context(fx, ['SPEC-018', ...selection.args]);
        const label = `armed=${armed} ${selection.args.join(' ')}`;
        expect(out.stderr, label).toBe('');
        expect(out.code, label).toBe(0);
        expect(out.stdout, label).toBe(line(expected, selection.fields));
        expect(Object.keys(JSON.parse(out.stdout)), label).toEqual([...selection.fields]);
        expect(out.stdout, label).not.toContain(SENTINEL);
      }
      expect(await tree(fx.dir), `armed=${armed}: no filesystem change`).toBe(before);
    }
  }, 10_000);
});
