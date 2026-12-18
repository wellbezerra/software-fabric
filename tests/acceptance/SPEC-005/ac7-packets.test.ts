import { basename } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type CliResult,
  createDir,
  expectRealProblems,
  outputLines,
  packet,
  removeDir,
  runValidate,
  without,
  writeJson,
} from './support.ts';

describe('AC7: packets are checked', () => {
  let dir = '';
  let roleFile = '';
  let resultPathFile = '';
  let roleResult: CliResult = { status: null, output: '' };
  let resultPathResult: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    roleFile = writeJson(dir, 'role-maintainer.json', { ...packet(), role: 'maintainer' });
    resultPathFile = writeJson(dir, 'no-result-path.json', without(packet(), 'result_path'));
    roleResult = runValidate([roleFile]);
    resultPathResult = runValidate([resultPathFile]);
  });

  afterAll(() => {
    if (dir !== '') {
      removeDir(dir);
    }
  });

  it('exits 1 with problem lines for a packet with role maintainer', () => {
    expect(roleResult.status).toBe(1);
    expectRealProblems(roleResult);
  });

  it('names the field role for the maintainer packet', () => {
    const lines = outputLines(roleResult.output).filter((line) =>
      line.includes(basename(roleFile)),
    );
    expect(lines.join('\n')).toMatch(/\brole\b/);
  });

  it('exits 1 with problem lines for a packet without result_path', () => {
    expect(resultPathResult.status).toBe(1);
    expectRealProblems(resultPathResult);
  });

  it('names the field result_path for the packet without it', () => {
    const lines = outputLines(resultPathResult.output).filter((line) =>
      line.includes(basename(resultPathFile)),
    );
    expect(lines.join('\n')).toMatch(/result_path/);
  });
});
