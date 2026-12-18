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

describe('AC2: front matter is checked by the schema', () => {
  let dir = '';
  let control = '';
  let riskFile = '';
  let issueFile = '';
  let ownerFile = '';
  let result: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    control = writeSpec(dir, 'SPEC-090-control.md', render());
    riskFile = writeSpec(
      dir,
      'SPEC-090-alpha.md',
      render({ front: replaceLine(BASE_FRONT, 'risk:', ['risk: extreme']) }),
    );
    issueFile = writeSpec(
      dir,
      'SPEC-090-beta.md',
      render({ front: BASE_FRONT.filter((line) => !line.startsWith('issue:')) }),
    );
    ownerFile = writeSpec(
      dir,
      'SPEC-090-gamma.md',
      render({ front: replaceLine(BASE_FRONT, 'budget:', ['budget: default', 'owner: me']) }),
    );
    result = runCheck([riskFile, issueFile, ownerFile]);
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

  it('exits 1 with problem lines', () => {
    expect(result.status).toBe(1);
    expectRealProblems(result);
  });

  it('names risk on a line for the file with risk: extreme', () => {
    expect(linesFor(result.output, riskFile, /\brisk\b/).length).toBeGreaterThan(0);
  });

  it('names issue on a line for the file without issue', () => {
    expect(linesFor(result.output, issueFile, /\bissue\b/).length).toBeGreaterThan(0);
  });

  it('names owner on a line for the file with the extra key owner: me', () => {
    expect(linesFor(result.output, ownerFile, /\bowner\b/).length).toBeGreaterThan(0);
  });
});
