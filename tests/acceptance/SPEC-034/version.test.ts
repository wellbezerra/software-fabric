import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const usageLine = 'usage: factory.ts version';

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Copies only the tracked files into a fresh temp directory and links the repository node_modules.
function makeCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec-034-'));
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '' && isRegularFile(join(repoRoot, file)));
  for (const file of tracked) {
    const target = join(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(repoRoot, file), target);
  }
  symlinkSync(join(repoRoot, 'node_modules'), join(dir, 'node_modules'), 'dir');
  return dir;
}

// Maps every relative path to a content hash (files) or a marker (symlinks, without following them).
function snapshot(
  dir: string,
  base = dir,
  out: Record<string, string> = {},
): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(base, full);
    if (entry.isSymbolicLink()) {
      out[rel] = 'symlink';
    } else if (entry.isDirectory()) {
      snapshot(full, base, out);
    } else {
      out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
    }
  }
  return out;
}

function runFactoryVersion(cwd: string, args: string[]) {
  const result = spawnSync('node', ['scripts/factory.ts', 'version', ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('SPEC-034: print the factory version', () => {
  it('AC1: version output and refusals', () => {
    const copies: string[] = [];
    try {
      // Valid package.json: one JSON line, exit 0, no files written.
      const valid = makeCopy();
      copies.push(valid);
      const manifest = JSON.parse(readFileSync(join(valid, 'package.json'), 'utf8')) as {
        name: unknown;
        version: unknown;
      };
      expect(typeof manifest.name).toBe('string');
      expect(typeof manifest.version).toBe('string');
      const validBefore = snapshot(valid);
      const ok = runFactoryVersion(valid, []);
      expect(ok.status).toBe(0);
      expect(ok.stderr).toBe('');
      expect(ok.stdout).toBe(
        `${JSON.stringify({ name: manifest.name, version: manifest.version })}\n`,
      );
      expect(snapshot(valid)).toEqual(validBefore);

      // Extra argument: exit 2, a stderr line naming the argument, then the usage line.
      const extra = makeCopy();
      copies.push(extra);
      const extraBefore = snapshot(extra);
      const surplus = runFactoryVersion(extra, ['surplus-arg-7']);
      expect(surplus.status).toBe(2);
      expect(surplus.stdout).toBe('');
      const lines = surplus.stderr.split('\n');
      const argLine = lines.findIndex((line) => line.includes('surplus-arg-7'));
      expect(argLine).toBeGreaterThanOrEqual(0);
      expect(lines[argLine + 1]?.trim()).toBe(usageLine);
      expect(snapshot(extra)).toEqual(extraBefore);

      // package.json without a version: exit 1, a stderr line naming the problem, no files written.
      const missing = makeCopy();
      copies.push(missing);
      const missingManifestPath = join(missing, 'package.json');
      const missingManifest = JSON.parse(readFileSync(missingManifestPath, 'utf8')) as Record<
        string,
        unknown
      >;
      delete missingManifest.version;
      writeFileSync(missingManifestPath, `${JSON.stringify(missingManifest, null, 2)}\n`);
      const missingBefore = snapshot(missing);
      const noVersion = runFactoryVersion(missing, []);
      expect(noVersion.status).toBe(1);
      expect(noVersion.stdout).toBe('');
      expect(noVersion.stderr).toContain('version');
      expect(snapshot(missing)).toEqual(missingBefore);
    } finally {
      for (const copy of copies) {
        rmSync(copy, { recursive: true, force: true });
      }
    }
  });
});
