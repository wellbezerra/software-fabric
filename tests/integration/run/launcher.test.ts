import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createLauncher } from '../../../src/run/launcher.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'factory-launcher-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it.each([
  ['a normal exit', 'exit 0', 5000],
  ['a non-zero exit', 'exit 3', 5000],
  ['a timeout', 'sleep 5', 200],
])('kills a background child of the session after %s', async (_name, tail, timeoutMs) => {
  const file = join(dir, 'f');
  writeFileSync(file, '');
  const outcome = await createLauncher()({
    command: 'sh',
    args: ['-c', `(sleep 0.3; echo x >> ${file}) & ${tail}`],
    cwd: dir,
    env: { PATH: process.env.PATH ?? '' },
    timeoutMs,
  });
  expect(outcome.spawnError).toBeUndefined();
  await sleep(600);
  expect(readFileSync(file, 'utf8')).toBe('');
});
