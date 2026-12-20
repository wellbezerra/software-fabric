import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// SPEC-032 AC1: `factory version` output and refusals, proven in temporary copies of the
// tracked files. The validator reads only the spec; the implementation is not an input.

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const VALID_PACKAGE = { name: 'fixture-factory', version: '9.8.7', private: true, type: 'module' };
const created: string[] = [];

afterAll(() => {
  for (const dir of created) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeCopy(packageJson: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec-032-'));
  created.push(dir);
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path.length > 0 && path !== 'package.json');
  for (const path of tracked) {
    const source = join(REPO, path);
    if (statSync(source, { throwIfNoEntry: false })?.isFile() !== true) {
      continue;
    }
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}

function snapshot(root: string, dir = root, out: Record<string, string> = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const key = full.slice(root.length + 1);
    if (entry.isSymbolicLink()) {
      out[key] = `link:${readlinkSync(full)}`;
    } else if (entry.isDirectory()) {
      out[`${key}/`] = 'dir';
      snapshot(root, full, out);
    } else {
      out[key] = `sha256:${createHash('sha256').update(readFileSync(full)).digest('hex')}`;
    }
  }
  return out;
}

function runFactory(dir: string, args: string[]) {
  const result = spawnSync(process.execPath, ['scripts/factory.ts', 'version', ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 8000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('AC1: version output and refusals', () => {
  it('prints name and version as one JSON line and exits 0 for a valid package.json', () => {
    const dir = makeCopy(VALID_PACKAGE);
    const before = snapshot(dir);

    const result = runFactory(dir, []);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('{"name":"fixture-factory","version":"9.8.7"}\n');
    expect(result.stderr).toBe('');
    expect(snapshot(dir)).toEqual(before);
  });

  it('exits 2 and names the extra argument, with the usage line', () => {
    const dir = makeCopy(VALID_PACKAGE);
    const before = snapshot(dir);

    const result = runFactory(dir, ['extra-arg']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('extra-arg');
    expect(result.stderr).toContain('usage: factory.ts version');
    expect(result.stdout).not.toContain('"version"');
    expect(snapshot(dir)).toEqual(before);
  });

  it('exits 1 and names the missing version when package.json has none', () => {
    const dir = makeCopy({ name: 'fixture-factory', private: true, type: 'module' });
    const before = snapshot(dir);

    const result = runFactory(dir, []);

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/version/i);
    expect(result.stdout).not.toContain('"version"');
    expect(snapshot(dir)).toEqual(before);
  });
});
