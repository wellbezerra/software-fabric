import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { versionCommand } from '../../../src/version/index.ts';

function repo(pkg?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sf-version-'));
  if (pkg !== undefined) writeFileSync(join(dir, 'package.json'), pkg);
  return dir;
}

describe('versionCommand', () => {
  it('prints the name and version line', () => {
    const r = versionCommand(repo('{"name":"a","version":"1.2.3"}'), []);
    expect(r).toEqual({ stdout: '{"name":"a","version":"1.2.3"}\n', stderr: '', exitCode: 0 });
  });
  it('refuses an extra argument', () => {
    const r = versionCommand(repo('{"name":"a","version":"1"}'), ['--x']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toBe('unexpected argument: --x\nusage: factory.ts version\n');
  });
  it('refuses a missing version, a missing file and invalid JSON', () => {
    const missing = versionCommand(repo('{"name":"a"}'), []);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain('version');
    expect(versionCommand(repo(), []).exitCode).toBe(1);
    expect(versionCommand(repo('{'), []).exitCode).toBe(1);
    expect(versionCommand(repo('null'), []).exitCode).toBe(1);
  });
});
