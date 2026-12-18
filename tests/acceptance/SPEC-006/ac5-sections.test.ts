import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASE_ENTRIES,
  type CliResult,
  createDir,
  type Entry,
  expectRealProblems,
  linesFor,
  removeDir,
  render,
  runCheck,
  writeSpec,
} from './support.ts';

interface Case {
  readonly slug: string;
  readonly text: string;
  readonly names: RegExp;
}

function withBody(entries: readonly Entry[], name: string, body: string): Entry[] {
  return entries.map(([heading, text]) => (heading === name ? [heading, body] : [heading, text]));
}

const swapped: Entry[] = [BASE_ENTRIES[1], BASE_ENTRIES[0], ...BASE_ENTRIES.slice(2)] as Entry[];

const CASES: Case[] = [
  {
    slug: 'case-a',
    text: render({ entries: BASE_ENTRIES.filter(([heading]) => heading !== 'Non-goals') }),
    names: /Non-goals/i,
  },
  {
    slug: 'case-b',
    text: render({ entries: swapped }),
    names: /Objective|Context/i,
  },
  {
    slug: 'case-c',
    text: render({ entries: withBody(BASE_ENTRIES, 'Docs impact', '') }),
    names: /Docs impact/i,
  },
  {
    slug: 'case-d',
    text: render({
      entries: withBody(BASE_ENTRIES, 'Objective', 'First paragraph.\n\nSecond paragraph.'),
    }),
    names: /Objective/i,
  },
];

describe('AC5: sections are complete and in order', () => {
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
    it(`exits 1 for ${testCase.slug} and names the section`, () => {
      const result = results[index];
      const file = files[index];
      expect(result?.status).toBe(1);
      expectRealProblems(result ?? { status: null, output: '' });
      expect(linesFor(result?.output ?? '', file ?? '', testCase.names).length).toBeGreaterThan(0);
    });
  }
});
