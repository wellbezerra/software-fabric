import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

function run(cwd: string, args: string[] = []) {
  const r = spawnSync('node', [join(root, 'scripts/factory.ts'), 'version', ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function copy(pkg: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sf-version-'));
  writeFileSync(join(dir, 'package.json'), pkg);
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

describe('factory version', () => {
  it('prints the repository name and version', () => {
    const r = run(root);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^\{"name":"software-fabric","version":"[^"]+"\}\n$/);
  });
  it('refuses an extra argument and a missing version, writing nothing', () => {
    const dir = copy('{"name":"a"}');
    const before = readdirSync(dir).sort();
    const missing = run(dir);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('version');
    const extra = run(copy('{"name":"a","version":"1.0.0"}'), ['--bogus']);
    expect(extra.code).toBe(2);
    expect(extra.err).toContain('--bogus');
    expect(extra.err).toContain('usage: factory.ts version');
    expect(readdirSync(dir).sort()).toEqual(before);
  });
});
