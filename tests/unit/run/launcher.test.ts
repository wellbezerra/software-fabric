import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createLauncher } from '../../../src/run/launcher.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'factory-launcher-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function spec(timeoutMs: number, command = process.execPath) {
  return { command, args: [], cwd: dir, env: { PATH: process.env.PATH ?? '' }, timeoutMs };
}
function script(body: string): string {
  const file = join(dir, 's.js');
  writeFileSync(file, body);
  return file;
}

it('captures output and exit code', async () => {
  const file = script('console.log("out"); console.error("err"); process.exit(3);');
  expect(await createLauncher([file])(spec(5000))).toMatchObject({
    exitCode: 3,
    stdout: 'out\n',
    stderr: 'err\n',
    timedOut: false,
  });
});

it('reports a missing binary', async () => {
  const outcome = await createLauncher()(spec(5000, join(dir, 'missing-binary')));
  expect(outcome.spawnError).toBe('ENOENT');
});

it('kills the whole process tree on timeout', async () => {
  const pidFile = join(dir, 'pid');
  const file = script(
    `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});require('node:fs').writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setInterval(()=>{},1000);`,
  );
  const outcome = await createLauncher([file])(spec(400));
  expect(outcome.timedOut).toBe(true);
  const { readFileSync } = await import('node:fs');
  const grandchild = Number(readFileSync(pidFile, 'utf8'));
  await new Promise((done) => setTimeout(done, 100));
  expect(() => process.kill(grandchild, 0)).toThrow();
});
