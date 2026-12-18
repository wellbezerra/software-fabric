import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BASE_FRONT,
  type CliResult,
  createDir,
  expectRealProblems,
  linesFor,
  removeDir,
  render,
  runCheck,
  writeSpec,
} from './support.ts';

describe('AC4: the id, the file name and the title agree', () => {
  let dir = '';
  let control = '';
  let idFile = '';
  let titleFile = '';
  let idResult: CliResult = { status: null, output: '' };
  let titleResult: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    control = writeSpec(dir, 'SPEC-090-control.md', render());
    // A valid spec (id SPEC-006) saved under the name of SPEC-007.
    idFile = writeSpec(
      dir,
      'SPEC-007-x.md',
      render({
        front: BASE_FRONT.map((line) => line.replace('SPEC-090', 'SPEC-006')),
        heading: '# SPEC-006: Sample factory check spec',
      }),
    );
    // The heading title differs from the front matter title.
    titleFile = writeSpec(
      dir,
      'SPEC-090-heading-drift.md',
      render({ heading: '# SPEC-090: A different heading title' }),
    );
    idResult = runCheck([idFile]);
    titleResult = runCheck([titleFile]);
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

  it('exits 1 when the id differs from the file name', () => {
    expect(idResult.status).toBe(1);
    expectRealProblems(idResult);
  });

  it('names id on a problem line for the mismatched file name', () => {
    expect(linesFor(idResult.output, idFile, /\bid\b/).length).toBeGreaterThan(0);
  });

  it('exits 1 when the heading title differs from the title', () => {
    expect(titleResult.status).toBe(1);
    expectRealProblems(titleResult);
  });

  it('names title on a problem line for the heading drift', () => {
    expect(linesFor(titleResult.output, titleFile, /\btitle\b/).length).toBeGreaterThan(0);
  });
});
