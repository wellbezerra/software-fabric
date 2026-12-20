// AC3: missing, stale, malformed or forged checkpoints fall back to the canonical projection of
// the verified ledger without writing; corrupt history fails with no context, whatever the snapshot.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CHECKPOINT,
  canonical,
  LEDGER,
  project,
  projectPrefix,
  Repo,
  SPEC,
  tree,
} from './support.ts';

let base: Repo;

beforeAll(() => {
  base = Repo.create('ac3');
  base.draft();
  const a = base.tryApprove();
  if (a.status !== 0) throw new Error(a.stderr);
  base.branch();
  base.next();
}, 30_000);

afterAll(() => base?.cleanup());

function genuine(): Record<string, unknown> {
  return JSON.parse(base.read(CHECKPOINT)) as Record<string, unknown>;
}

const untrusted: { label: string; apply: (fx: Repo) => void }[] = [
  { label: 'missing', apply: (fx) => rmSync(fx.path(CHECKPOINT)) },
  {
    label: 'stale (an earlier verified state)',
    apply: (fx) => fx.write(CHECKPOINT, canonical(projectPrefix(fx.read(LEDGER), 1))),
  },
  { label: 'malformed JSON', apply: (fx) => fx.write(CHECKPOINT, '{"schema":"checkpoint.v1",') },
  { label: 'empty file', apply: (fx) => fx.write(CHECKPOINT, '') },
  { label: 'wrong schema', apply: (fx) => fx.write(CHECKPOINT, '{"schema":"other"}\n') },
  {
    label: 'forged state',
    apply: (fx) => fx.write(CHECKPOINT, `${JSON.stringify({ ...genuine(), state: 'merged' })}\n`),
  },
  {
    label: 'forged tip',
    apply: (fx) =>
      fx.write(CHECKPOINT, `${JSON.stringify({ ...genuine(), tip: 'a'.repeat(64) })}\n`),
  },
  {
    label: 'extra field',
    apply: (fx) => fx.write(CHECKPOINT, `${JSON.stringify({ ...genuine(), notes: 'x' })}\n`),
  },
];

describe('AC3: missing or untrusted state', () => {
  for (const c of untrusted) {
    it(`a ${c.label} checkpoint yields the canonical projection read-only`, () => {
      const fx = base.copy('ac3-cp');
      try {
        c.apply(fx);
        const before = tree(fx.dir);
        for (const args of [[], ['--fields', 'state,tip']]) {
          const r = fx.context(...args);
          expect(r.status, r.stderr).toBe(0);
          const fields = args.length === 0 ? undefined : (['state', 'tip'] as const);
          expect(r.stdout).toBe(canonical(project(fx.read(LEDGER)), fields));
        }
        expect(tree(fx.dir)).toEqual(before);
      } finally {
        fx.cleanup();
      }
    });
  }

  const corrupt: { label: string; apply: (lines: string[]) => string }[] = [
    { label: 'a truncated last line', apply: (l) => `${l.join('\n')}\n{"schema":"ledger` },
    {
      label: 'an edited earlier event',
      apply: (l) => `${[l[0]?.replace(`"${SPEC}"`, '"SPEC-938"'), ...l.slice(1)].join('\n')}\n`,
    },
    { label: 'a removed middle event', apply: (l) => `${[l[0], ...l.slice(2)].join('\n')}\n` },
    { label: 'a non-JSON line', apply: (l) => `${l.join('\n')}\nnot json\n` },
  ];

  for (const c of corrupt) {
    it(`history with ${c.label} fails without context even beside a genuine checkpoint`, () => {
      const fx = base.copy('ac3-corrupt');
      try {
        const lines = fx.lines();
        expect(lines.length).toBeGreaterThanOrEqual(3);
        fx.write(LEDGER, c.apply(lines));
        const before = tree(fx.dir);
        for (const args of [[], ['--fields', 'state']]) {
          const r = fx.context(...args);
          expect(r.status).toBe(1);
          expect(r.stdout).toBe('');
          expect(r.stderr.trim().length).toBeGreaterThan(0);
        }
        expect(tree(fx.dir)).toEqual(before);
      } finally {
        fx.cleanup();
      }
    });
  }
});
