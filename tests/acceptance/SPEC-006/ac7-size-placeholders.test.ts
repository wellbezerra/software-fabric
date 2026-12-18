import { Buffer } from 'node:buffer';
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

const TARGET_BYTES = 8193;

function padded(): string {
  const unpadded = render();
  // The Context paragraph gets a trailing run of letters: " " plus k letters adds k + 1 bytes.
  const pad = TARGET_BYTES - Buffer.byteLength(unpadded) - 1;
  const entries: Entry[] = BASE_ENTRIES.map(([heading, body]) =>
    heading === 'Context' ? [heading, `${body} ${'x'.repeat(pad)}`] : [heading, body],
  );
  return render({ entries });
}

describe('AC7: size and placeholders', () => {
  let dir = '';
  let control = '';
  let big = '';
  let bigResult: CliResult = { status: null, output: '' };
  let templateResult: CliResult = { status: null, output: '' };

  beforeAll(() => {
    dir = createDir();
    control = writeSpec(dir, 'SPEC-090-control.md', render());
    big = writeSpec(dir, 'SPEC-090-padded.md', padded());
    bigResult = runCheck([big]);
    templateResult = runCheck(['docs/specs/TEMPLATE.md']);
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

  it('the padded fixture is exactly 8193 bytes', () => {
    expect(Buffer.byteLength(padded())).toBe(TARGET_BYTES);
  });

  it('exits 1 for a spec of 8193 bytes and names the size', () => {
    expect(bigResult.status).toBe(1);
    expectRealProblems(bigResult);
    expect(
      linesFor(bigResult.output, big, /8192|size|bytes|KB|large|long/i).length,
    ).toBeGreaterThan(0);
  });

  it('exits 1 for docs/specs/TEMPLATE.md and names a placeholder', () => {
    expect(templateResult.status).toBe(1);
    expectRealProblems(templateResult);
    expect(
      linesFor(templateResult.output, 'TEMPLATE.md', /\{\{|placeholder/i).length,
    ).toBeGreaterThan(0);
  });
});
