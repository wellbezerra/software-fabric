import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, cli, type Fixture, fixture, SPEC } from '../SPEC-018/support.ts';
import {
  CHECKPOINT,
  expectedLine,
  FIELDS,
  ledgerText,
  type Projection,
  project,
  raw,
  SENTINEL,
  tree,
  tryApprove,
} from './support.ts';

const LEDGER = `docs/ledger/${SPEC}.jsonl`;
let fx: Fixture;
let projection: Projection;

describe('SPEC-019 AC2: selective context', () => {
  beforeAll(async () => {
    fx = await fixture();
    // Put sensitive free text in the notes of the first event, then extend the history.
    const [first] = (await ledgerText(fx.dir)).split('\n');
    const event = JSON.parse(first ?? '') as Record<string, unknown>;
    await writeFile(join(fx.dir, LEDGER), `${JSON.stringify({ ...event, notes: SENTINEL })}\n`);
    const approved = await tryApprove(fx);
    expect(approved.code, approved.stderr).toBe(0);
    expect(await ledgerText(fx.dir)).toContain(SENTINEL);
    const verified = await cli(fx, ['ledger', 'verify', SPEC]);
    expect(verified.code, verified.stderr).toBe(0);
    projection = project(await ledgerText(fx.dir));
    expect(projection.state).toBe('approved');
  }, 10_000);

  afterAll(cleanup);

  const selectors: { args: string[]; fields: readonly string[] }[] = [
    { args: [], fields: FIELDS },
    { args: ['--fields', 'tip,state'], fields: ['state', 'tip'] },
    { args: ['--fields', 'round'], fields: ['round'] },
    { args: ['--fields', 'ts,schema,issue'], fields: ['schema', 'issue', 'ts'] },
    { args: ['--fields', [...FIELDS].reverse().join(',')], fields: FIELDS },
  ];

  for (const armed of [true, false]) {
    it(`AC2: ${armed ? 'armed' : 'disarmed'} context emits exactly the requested fields, no sentinel and no file change`, async () => {
      const config = join(fx.dir, 'factory.yaml');
      const original = await readFile(config, 'utf8');
      const wanted = original.replace(/^armed: (true|false)$/m, `armed: ${armed}`);
      expect(wanted).toMatch(new RegExp(`^armed: ${armed}$`, 'm'));
      await writeFile(config, wanted);
      try {
        for (const { args, fields } of selectors) {
          const before = await tree(fx.dir);
          const out = await raw(fx.dir, fx.env, ['context', SPEC, ...args]);
          expect(out.code, out.stderr).toBe(0);
          expect(out.stderr).toBe('');
          expect(out.stdout).toBe(expectedLine(projection, fields));
          expect(Object.keys(JSON.parse(out.stdout))).toEqual(
            FIELDS.filter((field) => fields.includes(field)),
          );
          expect(out.stdout).not.toContain(SENTINEL);
          expect(await tree(fx.dir)).toEqual(before);
        }
        expect(await readFile(join(fx.dir, CHECKPOINT), 'utf8')).not.toContain(SENTINEL);
      } finally {
        await writeFile(config, original);
      }
    }, 10_000);
  }
});
