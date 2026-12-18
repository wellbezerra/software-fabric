import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASE_ENTRIES,
  BASE_FRONT,
  type CliResult,
  createDir,
  criteriaBody,
  criterion,
  type Entry,
  expectRealProblems,
  linesFor,
  removeDir,
  render,
  replaceLine,
  runCheck,
  writeSpec,
} from './support.ts';

interface Case {
  readonly slug: string;
  readonly text: string;
  readonly names: RegExp;
}

function withCriteria(blocks: readonly string[]): Entry[] {
  return BASE_ENTRIES.map(([heading, body]) =>
    heading === 'Acceptance criteria' ? [heading, criteriaBody(blocks)] : [heading, body],
  );
}

const EIGHT = Array.from({ length: 8 }, (_, index) => criterion(index + 1));

const CASES: Case[] = [
  {
    slug: 'nine',
    text: render({ entries: withCriteria(Array.from({ length: 9 }, (_, i) => criterion(i + 1))) }),
    names: /criteri|AC9|\b9\b/i,
  },
  {
    slug: 'numbering',
    text: render({
      entries: withCriteria([criterion(1), criterion(3, { heading: 'AC3: Sample criterion 3' })]),
    }),
    names: /AC2|AC3|number|gap|order/i,
  },
  {
    slug: 'no-then',
    text: render({ entries: withCriteria([criterion(1, { omitThen: true }), criterion(2)]) }),
    names: /AC1|Then/,
  },
  {
    slug: 'manual-layer',
    text: render({ entries: withCriteria([criterion(1, { layer: 'manual' }), criterion(2)]) }),
    names: /AC1|manual|layer/,
  },
  {
    slug: 'deferred',
    text: render({
      front: replaceLine(BASE_FRONT, 'deferred_proofs:', [
        'deferred_proofs: ["AC9 — not written yet — owner"]',
      ]),
      entries: withCriteria(EIGHT),
    }),
    names: /AC9|deferred/i,
  },
];

describe('AC6: acceptance criteria follow the scenario format', () => {
  let dir = '';
  let control = '';
  const files: string[] = [];
  const results: CliResult[] = [];

  beforeAll(() => {
    dir = createDir();
    control = writeSpec(dir, 'SPEC-090-control.md', render());
    for (const testCase of CASES) {
      files.push(writeSpec(dir, `SPEC-090-${testCase.slug}.md`, testCase.text));
    }
    for (const file of files) {
      results.push(runCheck([file]));
    }
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('positive control: the valid base spec exits 0', () => {
    const run = runCheck([control]);
    expect(run.status).toBe(0);
    expect(run.output.trim()).toBe('');
  });

  for (const [index, testCase] of CASES.entries()) {
    it(`exits 1 for the ${testCase.slug} case and names the criterion`, () => {
      const result = results[index] ?? { status: null, output: '' };
      const file = files[index] ?? '';
      expect(result.status).toBe(1);
      expectRealProblems(result);
      expect(linesFor(result.output, file, testCase.names).length).toBeGreaterThan(0);
    });
  }
});
