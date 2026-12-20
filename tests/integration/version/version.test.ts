import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'version-int-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function factory(...args: string[]) {
  return spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
}

it('prints the JSON line, refuses extras and a missing version, and writes nothing', () => {
  writeFileSync(join(dir, 'package.json'), '{"name":"demo","version":"4.5.6"}');
  const before = readdirSync(dir).sort();

  const ok = factory('version');
  expect(ok.status).toBe(0);
  expect(ok.stdout).toBe('{"name":"demo","version":"4.5.6"}\n');

  const extra = factory('version', '--bogus');
  expect(extra.status).toBe(2);
  expect(extra.stderr).toContain('--bogus');
  expect(extra.stderr).toContain('usage: factory.ts version');

  writeFileSync(join(dir, 'package.json'), '{"name":"demo"}');
  const before2 = readdirSync(dir).sort();
  const missing = factory('version');
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain('version');

  expect(before).toEqual(before2);
  expect(readdirSync(dir).sort()).toEqual(before);
});
