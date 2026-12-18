import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { releaseConfig } from '../../../src/release/config.ts';
import { versionPattern } from '../../../src/release/manifest.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function root(yaml: string) {
  const d = mkdtempSync(join(tmpdir(), 'rel-cfg-'));
  dirs.push(d);
  writeFileSync(join(d, 'factory.yaml'), yaml);
  return d;
}
const base = 'github:\n  owner: o\n  repo: r\n  appId: 1\n';

test('reads release keys with defaults', () => {
  const c = releaseConfig(
    root(
      `armed: true\n${base}project:\n  sprint: S1\nrelease:\n  owner: boss\n  priority: P1\n  milestone: M2\n  issues: [5, 3, 5]\n`,
    ),
  );
  expect(c).toMatchObject({ owner: 'boss', status: 'In review', sprint: 'S1', issues: [3, 5] });
});

test('refuses disarmed, missing and malformed configuration', () => {
  expect(() => releaseConfig(root(`armed: false\n${base}`))).toThrow('disarmed');
  expect(() => releaseConfig(root(`armed: true\n${base}`))).toThrow('release');
  expect(() =>
    releaseConfig(
      root(
        `armed: true\n${base}release:\n  owner: b\n  priority: P\n  milestone: M\n  issues: [x]\n`,
      ),
    ),
  ).toThrow('release.issues');
});

test('versions are strict vX.Y.Z', () => {
  expect(versionPattern.test('v1.2.3')).toBe(true);
  expect(versionPattern.test('1.2.3')).toBe(false);
  expect(versionPattern.test('v1.2')).toBe(false);
});
