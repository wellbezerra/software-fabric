import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASE_FRONT,
  type CliResult,
  createDir,
  expectRealProblems,
  linesFor,
  removeDir,
  render,
  replaceLine,
  runCheck,
  writeSpec,
} from './support.ts';

describe('AC3: front matter outside the YAML subset is refused', () => {
  let dir = '';
  let control = '';
  let nestedFile = '';
  let unclosedFile = '';
  let nestedResult: CliResult = { status: null, output: '' };
  let unclosedResult: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    control = writeSpec(dir, 'SPEC-090-control.md', render());
    nestedFile = writeSpec(
      dir,
      'SPEC-090-nested.md',
      render({ front: replaceLine(BASE_FRONT, 'budget:', ['budget:', '  usd: 5']) }),
    );
    unclosedFile = writeSpec(dir, 'SPEC-090-unclosed.md', render({ closeFront: false }));
    nestedResult = runCheck([nestedFile]);
    unclosedResult = runCheck([unclosedFile]);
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

  it('exits 1 for a nested map under budget', () => {
    expect(nestedResult.status).toBe(1);
    expectRealProblems(nestedResult);
  });

  it('names the nested-map file on a problem line', () => {
    expect(linesFor(nestedResult.output, nestedFile, /.*/).length).toBeGreaterThan(0);
  });

  it('exits 1 for front matter with no closing ---', () => {
    expect(unclosedResult.status).toBe(1);
    expectRealProblems(unclosedResult);
  });

  it('names the unclosed file on a problem line', () => {
    expect(linesFor(unclosedResult.output, unclosedFile, /.*/).length).toBeGreaterThan(0);
  });
});
