import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, factory, readPackage, snapshot, trackedCopy, writePackage } from './support.ts';

afterEach(cleanup);

describe('SPEC-032 AC1: factory version output and refusals', () => {
  it('prints the name and version as one JSON line and exits 0, writing no files', async () => {
    const dir = await trackedCopy();
    const pkg = await readPackage(dir);
    pkg.version = '9.8.7-acceptance';
    await writePackage(dir, pkg);
    expect(typeof pkg.name).toBe('string');
    const before = await snapshot(dir);

    const run = await factory(dir, ['version']);

    expect(run.code).toBe(0);
    expect(run.stdout).toBe(`${JSON.stringify({ name: pkg.name, version: '9.8.7-acceptance' })}\n`);
    expect(await snapshot(dir)).toEqual(before);
  });

  it('exits 2 naming the extra argument and printing the usage line, writing no files', async () => {
    const dir = await trackedCopy();
    const before = await snapshot(dir);

    const run = await factory(dir, ['version', 'surplus-arg-4711']);

    expect(run.code).toBe(2);
    expect(run.stdout).toBe('');
    const lines = run.stderr.split('\n').filter((line) => line.trim() !== '');
    expect(lines.some((line) => line.includes('surplus-arg-4711'))).toBe(true);
    expect(lines.some((line) => line.includes('usage: factory.ts version'))).toBe(true);
    expect(await snapshot(dir)).toEqual(before);
  });

  it('exits 1 naming the missing version, writing no files', async () => {
    const dir = await trackedCopy();
    const pkg = await readPackage(dir);
    delete pkg.version;
    await writePackage(dir, pkg);
    const before = await snapshot(dir);

    const run = await factory(dir, ['version']);

    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/version/i);
    expect(await snapshot(dir)).toEqual(before);
  });
});
