// AC2: context emits exactly the requested JSON fields and no sentinel, armed or disarmed, and
// changes nothing on disk.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkpointRel,
  type Field,
  Fixture,
  ledgerRel,
  line,
  projectLedger,
  SENTINEL,
  snapshotTree,
} from './support.ts';

let base: Fixture;

beforeAll(() => {
  base = new Fixture('ac2');
  base.createDraft();
  base.approve();
  base.startBranch();
  base.implement(`implementer notes ${SENTINEL}`);
}, 30_000);

afterAll(() => base?.cleanup());

const selections: { args: string[]; fields: Field[] }[] = [
  { args: [], fields: ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] },
  { args: ['--fields', 'state'], fields: ['state'] },
  { args: ['--fields', 'tip,state'], fields: ['state', 'tip'] },
  { args: ['--fields', 'ts,round,issue'], fields: ['issue', 'round', 'ts'] },
  {
    args: ['--fields', 'ts,tip,state,schema,spec,round,issue'],
    fields: ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'],
  },
];

describe('AC2: selective context', () => {
  it('holds the sentinel in the ledger notes but never in the checkpoint', () => {
    expect(base.read(ledgerRel)).toContain(SENTINEL);
    expect(base.read(checkpointRel)).not.toContain(SENTINEL);
  });

  for (const armed of [true, false]) {
    for (const sel of selections) {
      it(`${armed ? 'armed' : 'disarmed'}: context ${sel.args.join(' ') || '(no selector)'}`, () => {
        const fx = base.clone(`ac2-${armed}`);
        try {
          fx.write('factory.yaml', `armed: ${armed}\n`);
          const expected = line(projectLedger(fx.read(ledgerRel)), sel.fields);
          const before = snapshotTree(fx.dir);
          const gitBefore = fx.gitOk('status', '--porcelain', '--untracked-files=all');

          const r = fx.context(sel.args);

          expect(r.status).toBe(0);
          expect(r.stderr).toBe('');
          expect(r.stdout).toBe(expected);
          expect(Object.keys(JSON.parse(r.stdout) as object)).toEqual(sel.fields);
          expect(r.stdout).not.toContain(SENTINEL);
          expect(r.stderr).not.toContain(SENTINEL);
          expect(snapshotTree(fx.dir)).toEqual(before);
          expect(fx.gitOk('status', '--porcelain', '--untracked-files=all')).toBe(gitBefore);
        } finally {
          fx.cleanup();
        }
      });
    }
  }
});
