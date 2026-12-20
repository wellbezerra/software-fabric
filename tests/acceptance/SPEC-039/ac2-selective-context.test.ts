// AC2: context emits exactly the requested fields of the verified projection, never the sensitive
// notes, armed or disarmed, and changes nothing on disk.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  canonical,
  cleanup,
  cli,
  FIELDS,
  type Fixture,
  fixture,
  git,
  LEDGER,
  ledgerLines,
  project,
  SENTINEL,
  SPEC,
  setArmed,
  tree,
} from './support.ts';

afterEach(cleanup);

/** A verified two-event history whose first event carries the sentinel in its notes. */
async function sensitiveHistory(): Promise<Fixture> {
  const fx = await fixture();
  const path = join(fx.dir, LEDGER);
  const [first] = ledgerLines(await readFile(path, 'utf8'));
  const event = JSON.parse(first as string) as Record<string, unknown>;
  event.notes = `${SENTINEL} owner note with private detail`;
  await writeFile(path, `${JSON.stringify(event)}\n`);
  await approve(fx);
  const text = await readFile(path, 'utf8');
  expect(text).toContain(SENTINEL);
  expect(ledgerLines(text)).toHaveLength(2);
  expect((await cli(fx, ['ledger', 'verify', SPEC])).code).toBe(0);
  return fx;
}

const selectors: (readonly string[])[] = [
  FIELDS,
  ['state'],
  ['tip', 'state'],
  ['round'],
  ['ts', 'schema'],
  ['issue', 'spec', 'round'],
  ['ts', 'round', 'tip', 'state', 'issue', 'spec', 'schema'],
];

async function expectSelective(fx: Fixture) {
  const expected = project(await readFile(join(fx.dir, LEDGER), 'utf8'));
  const before = await tree(fx.dir);
  const head = await git(fx.dir, 'rev-parse', 'HEAD');
  const status = await git(fx.dir, 'status', '--porcelain', '--untracked-files=all');

  const all = await cli(fx, ['context', SPEC]);
  expect(all).toEqual({ code: 0, stdout: `${canonical(expected)}\n`, stderr: '' });
  for (const fields of selectors) {
    const run = await cli(fx, ['context', SPEC, '--fields', fields.join(',')]);
    expect(run.code, fields.join(',')).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toBe(`${canonical(expected, fields)}\n`);
    const parsed = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(FIELDS.filter((f) => fields.includes(f)));
    expect(run.stdout).not.toContain(SENTINEL);
    expect(run.stdout).not.toContain('notes');
    expect(run.stdout).not.toContain('armed');
  }
  expect(all.stdout).not.toContain(SENTINEL);
  expect(await tree(fx.dir)).toEqual(before);
  expect(await git(fx.dir, 'rev-parse', 'HEAD')).toBe(head);
  expect(await git(fx.dir, 'status', '--porcelain', '--untracked-files=all')).toBe(status);
}

describe('AC2 selective context', () => {
  it('emits the requested fields only, with no sentinel and no writes, while armed', async () => {
    const fx = await sensitiveHistory();
    await expectSelective(fx);
  });

  it('gives the same answers while disarmed', async () => {
    const fx = await sensitiveHistory();
    const armed = await cli(fx, ['context', SPEC]);
    await setArmed(fx, false);
    expect((await cli(fx, ['status', SPEC])).stdout).toContain('"armed":false');
    await expectSelective(fx);
    expect((await cli(fx, ['context', SPEC])).stdout).toBe(armed.stdout);
  });
});
