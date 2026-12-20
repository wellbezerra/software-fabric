// AC2: context emits exactly the requested fields of the verified projection, never the sentinel
// written in notes, armed or disarmed, and changes nothing on disk.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHECKPOINT,
  canonical,
  FIELDS,
  type Field,
  LEDGER,
  project,
  Repo,
  SENTINEL,
  SPEC,
  tree,
} from './support.ts';

let armed: Repo;
let disarmed: Repo;

beforeAll(() => {
  armed = Repo.create('ac2');
  armed.draft();
  const a = armed.tryApprove();
  if (a.status !== 0) throw new Error(a.stderr);
  armed.branch();
  armed.prepareImplementer(`notes carry ${SENTINEL}`);
  armed.ok(['submit', SPEC]);
  disarmed = armed.copy('ac2-disarmed');
  disarmed.write('factory.yaml', 'armed: false\n');
}, 40_000);

afterAll(() => {
  armed?.cleanup();
  disarmed?.cleanup();
});

const selectors: { arg: string | null; fields: Field[] }[] = [
  { arg: null, fields: [...FIELDS] },
  { arg: 'state', fields: ['state'] },
  { arg: 'tip,state', fields: ['state', 'tip'] },
  { arg: 'ts,round,spec', fields: ['spec', 'round', 'ts'] },
  { arg: 'issue,schema', fields: ['schema', 'issue'] },
  { arg: 'round,ts,tip,state,issue,spec,schema', fields: [...FIELDS] },
];

describe('AC2: selective context', () => {
  it('the fixture history holds the sentinel (precondition)', () => {
    expect(armed.read(LEDGER)).toContain(SENTINEL);
  });

  for (const [label, get] of [
    ['armed', () => armed],
    ['disarmed', () => disarmed],
  ] as const) {
    for (const s of selectors) {
      it(`${label}: ${s.arg ?? 'no selector'} prints exactly ${s.fields.join(',')}`, () => {
        const fx = get();
        const before = tree(fx.dir);
        const gitBefore = fx.git('status', '--porcelain', '--untracked-files=all').stdout;
        const r = s.arg === null ? fx.context() : fx.context('--fields', s.arg);
        expect(r.status, r.stderr).toBe(0);
        expect(r.stderr).toBe('');
        expect(r.stdout).toBe(canonical(project(fx.read(LEDGER)), s.fields));
        expect(Object.keys(JSON.parse(r.stdout) as object)).toEqual(s.fields);
        expect(r.stdout).not.toContain(SENTINEL);
        expect(r.stdout).not.toMatch(/notes|armed/);
        expect(tree(fx.dir)).toEqual(before);
        expect(fx.git('status', '--porcelain', '--untracked-files=all').stdout).toBe(gitBefore);
      });
    }
  }

  it('the published checkpoint also excludes the sentinel', () => {
    expect(armed.read(CHECKPOINT)).not.toContain(SENTINEL);
  });
});
