import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { versionCommand } from '../../../src/version/index.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'version-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('prints name and version as one JSON line', () => {
  writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"1.2.3","other":1}');
  expect(versionCommand(dir, [])).toEqual({
    exitCode: 0,
    stdout: '{"name":"x","version":"1.2.3"}\n',
    stderr: '',
  });
});

it('refuses an extra argument with exit 2', () => {
  writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"1"}');
  const r = versionCommand(dir, ['--foo']);
  expect(r.exitCode).toBe(2);
  expect(r.stderr).toBe('unexpected argument: --foo\nusage: factory.ts version');
});

it('exits 1 when version is missing or not a string', () => {
  writeFileSync(join(dir, 'package.json'), '{"name":"x"}');
  expect(versionCommand(dir, [])).toMatchObject({ exitCode: 1 });
  expect(versionCommand(dir, []).stderr).toContain('version');
  writeFileSync(join(dir, 'package.json'), '{"name":"x","version":1}');
  expect(versionCommand(dir, []).exitCode).toBe(1);
});

it('exits 1 when package.json is unreadable or not an object', () => {
  expect(versionCommand(dir, []).exitCode).toBe(1);
  writeFileSync(join(dir, 'package.json'), 'null');
  expect(versionCommand(dir, [])).toMatchObject({ exitCode: 1 });
  writeFileSync(join(dir, 'package.json'), '{bad');
  expect(versionCommand(dir, []).stderr).toContain('package.json');
});
