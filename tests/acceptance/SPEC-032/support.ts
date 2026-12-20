import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
const copies: string[] = [];

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** A temp copy made from the tracked files (`git ls-files`) plus a symlink to node_modules. */
export async function trackedCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec032-'));
  copies.push(dir);
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' })
    .split('\0')
    .filter((path) => path !== '' && path !== 'node_modules' && !path.startsWith('node_modules/'));
  for (const path of listed) {
    const source = join(repo, path);
    const info = await lstat(source).catch(() => undefined);
    if (!info?.isFile()) continue;
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await copyFile(source, join(dir, path));
  }
  await symlink(await realpath(join(repo, 'node_modules')), join(dir, 'node_modules'));
  return dir;
}

/** Every file under `dir` (node_modules excluded) mapped to the sha256 of its bytes. */
export async function snapshot(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (current: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (rel === 'node_modules') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full, rel);
      else
        files.set(
          rel,
          createHash('sha256')
            .update(await readFile(full))
            .digest('hex'),
        );
    }
  };
  await walk(dir, '');
  return files;
}

/** Runs `node scripts/factory.ts <args>` inside `cwd` with a minimal environment. */
export function factory(cwd: string, args: string[]): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(cwd, 'scripts/factory.ts'), ...args], {
      cwd,
      env: { HOME: process.env.HOME ?? '', PATH: process.env.PATH ?? '', NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end();
  });
}

export async function readPackage(dir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
}

export async function writePackage(dir: string, pkg: Record<string, unknown>): Promise<void> {
  await writeFile(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

export async function cleanup(): Promise<void> {
  await Promise.all(copies.splice(0).map((path) => rm(path, { recursive: true, force: true })));
}
