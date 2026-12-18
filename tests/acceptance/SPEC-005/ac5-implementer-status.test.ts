import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  implementerResult,
  removeDir,
  runValidate,
  writeJson,
} from './support.ts';

describe('AC5: an implementer cannot report READY over a failing gate', () => {
  let dir = '';
  let readyFailing: CliResult = { status: null, output: '' };
  let blockedWithoutNotes: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    const base = implementerResult();
    const readyFile = writeJson(dir, 'ready-with-failing-gate.json', {
      ...base,
      status: 'READY',
      gates: [
        { name: 'gate:fast', status: 'pass' },
        { name: 'test:integration', status: 'fail' },
      ],
    });
    const blockedFile = writeJson(dir, 'blocked-without-notes.json', {
      ...base,
      status: 'BLOCKED',
    });
    readyFailing = runValidate([readyFile]);
    blockedWithoutNotes = runValidate([blockedFile]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 1 with problem lines for READY with one gate fail', () => {
    expect(readyFailing.status).toBe(1);
    expectRealProblems(readyFailing);
  });

  it('exits 1 with problem lines for BLOCKED without notes', () => {
    expect(blockedWithoutNotes.status).toBe(1);
    expectRealProblems(blockedWithoutNotes);
  });
});
