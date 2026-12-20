// AC3: missing, stale, malformed or forged checkpoints never change the answer; corrupt history
// fails without emitting any context. context never writes.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkpointRel,
  Fixture,
  ISSUE,
  ledgerRel,
  line,
  projectLedger,
  SPEC,
  snapshotTree,
} from './support.ts';

let base: Fixture;
let stale: string;

beforeAll(() => {
  base = new Fixture('ac3');
  base.createDraft();
  base.approve();
  stale = base.read(checkpointRel);
  base.startBranch();
  base.implement();
}, 30_000);

afterAll(() => base?.cleanup());

function forged(overrides: Record<string, unknown>): string {
  return `${JSON.stringify({
    schema: 'checkpoint.v1',
    spec: SPEC,
    issue: ISSUE,
    state: 'merged',
    tip: 'a'.repeat(64),
    round: 9,
    ts: '2001-01-01T00:00:00.000Z',
    ...overrides,
  })}\n`;
}

const checkpointCases: { label: string; content: () => string | null }[] = [
  { label: 'missing', content: () => null },
  { label: 'stale (an earlier batch)', content: () => stale },
  { label: 'malformed JSON', content: () => '{"schema":"checkpoint.v1",' },
  { label: 'empty file', content: () => '' },
  { label: 'schema-invalid', content: () => '{"schema":"checkpoint.v0","hello":"world"}\n' },
  { label: 'forged state, tip and round', content: () => forged({}) },
  {
    label: 'forged with the real tip but a different state',
    content: () => forged({ tip: projectLedger(base.read(ledgerRel)).tip, round: 1 }),
  },
];

describe('AC3: missing or untrusted state', () => {
  for (const c of checkpointCases) {
    it(`derives the canonical projection with a ${c.label} checkpoint and writes nothing`, () => {
      const fx = base.clone('ac3-cp');
      try {
        const canonical = line(projectLedger(fx.read(ledgerRel)));
        const content = c.content();
        if (content === null) rmSync(fx.path(checkpointRel));
        else fx.write(checkpointRel, content);
        const before = snapshotTree(fx.dir);

        const all = fx.context();
        const subset = fx.context(['--fields', 'state,tip']);

        expect(all.status).toBe(0);
        expect(all.stdout).toBe(canonical);
        expect(subset.status).toBe(0);
        const p = JSON.parse(canonical) as Record<string, unknown>;
        expect(subset.stdout).toBe(`${JSON.stringify({ state: p.state, tip: p.tip })}\n`);
        expect(snapshotTree(fx.dir)).toEqual(before);
        expect(fx.readOrNull(checkpointRel)).toBe(content);
      } finally {
        fx.cleanup();
      }
    });
  }

  const corruptions: { label: string; mutate: (lines: string[]) => string }[] = [
    {
      label: 'an edited earlier event (broken hash chain)',
      mutate: (l) =>
        `${l.map((x, i) => (i === 1 ? x.replace('"to":"approved"', '"to":"merged"') : x)).join('\n')}\n`,
    },
    { label: 'a garbage trailing line', mutate: (l) => `${l.join('\n')}\n{not json\n` },
    {
      label: 'a removed middle event',
      mutate: (l) => `${l.filter((_, i) => i !== 2).join('\n')}\n`,
    },
  ];

  for (const c of corruptions) {
    it(`fails without context for ${c.label}, even next to a valid checkpoint`, () => {
      const fx = base.clone('ac3-bad');
      try {
        const validCheckpoint = fx.read(checkpointRel);
        expect(validCheckpoint).toBe(line(projectLedger(fx.read(ledgerRel))));
        fx.write(ledgerRel, c.mutate(fx.ledgerLines()));
        const before = snapshotTree(fx.dir);

        for (const args of [[], ['--fields', 'state']]) {
          const r = fx.context(args);
          expect(r.status).toBe(1);
          expect(r.stdout).toBe('');
          expect(r.stderr.trim().length).toBeGreaterThan(0);
        }
        expect(snapshotTree(fx.dir)).toEqual(before);
        expect(fx.read(checkpointRel)).toBe(validCheckpoint);
      } finally {
        fx.cleanup();
      }
    });
  }
});
