import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, type Fixture, goodTest, runIn } from './helpers.ts';

const failing = [
  "import { expect, it } from 'vitest';",
  '',
  "it('fails', () => {",
  '  expect(1).toBe(2);',
  '});',
  '',
].join('\n');

function expectFail(result: { code: number | null; output: string }, ...needles: string[]) {
  expect(result.code).not.toBe(0);
  for (const needle of needles) {
    expect(result.output).toContain(needle);
  }
}

describe('gate:fast', () => {
  it('AC1 fails on a lint error and names the file', () => {
    const file = 'src/unused.ts';
    expectFail(runIn({ [file]: 'const unused = 1;\n' }), file);
  });

  it('AC2 fails on a format deviation and names the file', () => {
    const file = 'src/format.ts';
    expectFail(
      runIn({ [file]: 'export const a = "x";\nexport function f() {\n    return a;\n}\n' }),
      file,
    );
  });

  it('AC3 fails on an unchecked index access', () => {
    const file = 'src/types.ts';
    const src = 'export function first(array: number[]): number {\n  return array[0];\n}\n';
    expectFail(runIn({ [file]: src }), file, 'error TS');
  });

  it.each(['it', 'describe'])('AC4 fails on %s.only', (fn) => {
    const test = `import { describe, expect, it } from 'vitest';\n\n${fn}.only('x', () => {\n  ${fn === 'it' ? 'expect(1).toBe(1);' : "it('y', () => { expect(1).toBe(1); });"}\n});\n`;
    expectFail(runIn({ 'tests/unit/focus.test.ts': test }), 'noFocusedTests');
  });

  it.each(['it', 'describe'])('AC5 fails on %s.skip', (fn) => {
    const test = `import { describe, expect, it } from 'vitest';\n\n${fn}.skip('x', () => {\n  ${fn === 'it' ? 'expect(1).toBe(1);' : "it('y', () => { expect(1).toBe(1); });"}\n});\n`;
    expectFail(runIn({ 'tests/unit/skip.test.ts': test }), 'noSkippedTests');
  });

  it('AC6 fails on a ts-ignore comment', () => {
    const src = 'export const n: number = 1;\n// @ts-ignore\nexport const m: number = n;\n';
    expectFail(runIn({ 'src/ignore.ts': src }), 'noTsIgnore');
  });

  it('AC8 fails on a unit test slower than 1 s', () => {
    const test = [
      "import { expect, it } from 'vitest';",
      '',
      "it('slow case', async () => {",
      '  await new Promise((resolve) => setTimeout(resolve, 1500));',
      '  expect(1).toBe(1);',
      '});',
      '',
    ].join('\n');
    expectFail(runIn({ 'tests/unit/slow.test.ts': test }), 'slow case', 'timed out');
  });
});

describe('layer separation', () => {
  describe.each(['tests/integration/broken.test.ts', 'tests/acceptance/SPEC-999/broken.test.ts'])(
    'AC7 for %s',
    (file) => {
      let fixture: Fixture;
      beforeAll(() => {
        fixture = createFixture({ [file]: failing });
      });
      afterAll(() => {
        fixture.cleanup();
      });

      it(`AC7 gate:fast passes for ${file}`, () => {
        expect(fixture.run('gate:fast').code).toBe(0);
      });

      it(`AC7 gate:full fails and names ${file}`, () => {
        expectFail(fixture.run('gate:full'), file);
      });
    },
  );

  it('sanity: a clean fixture passes gate:fast', () => {
    const result = runIn({ 'tests/unit/other.test.ts': goodTest });
    expect(result.code).toBe(0);
  });
});
