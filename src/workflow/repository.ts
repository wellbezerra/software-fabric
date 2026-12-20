import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError } from '../ledger/index.ts';
import { checkSpec, parseFrontMatter } from '../specs/index.ts';

export const specDir = 'docs/specs';

export function rejectSymlinks(path: string): void {
  const parent = dirname(path);
  if (parent !== path) rejectSymlinks(parent);
  if (exists(path) && lstatSync(path).isSymbolicLink())
    throw new LedgerError(`${path}: symbolic links are refused`);
}

function readBytes(file: string): Buffer {
  rejectSymlinks(file);
  try {
    return readFileSync(file);
  } catch (error) {
    throw new LedgerError(
      `${file}: cannot read file (${(error as NodeJS.ErrnoException).code})`,
      2,
    );
  }
}

export function read(file: string): string {
  return readBytes(file).toString('utf8');
}

export function exists(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export function specFiles(root: string, id: string): string[] {
  const path = join(root, specDir);
  rejectSymlinks(path);
  return readdirSync(path)
    .filter((file) => file.startsWith(`${id}-`) && file.endsWith('.md'))
    .map((file) => `${specDir}/${file}`);
}

export function checkSpecText(schemas: SchemaSet, path: string, text: string): void {
  const schema = schemas.get('spec.v1');
  if (!schema) throw new LedgerError('missing spec.v1 schema', 2);
  const issues = checkSpec(path, text, schema);
  if (issues.length > 0) throw new LedgerError(issues.join('\n'));
}

export function readSpec(root: string, schemas: SchemaSet, id: string) {
  const files = specFiles(root, id);
  const path = files[0];
  if (files.length !== 1 || !path) throw new LedgerError(`${id}: expected one spec file`, 2);
  const bytes = readBytes(join(root, path));
  const text = bytes.toString('utf8');
  checkSpecText(schemas, path, text);
  const fm = parseFrontMatter(text.split(/\r?\n/));
  if (!fm.ok) throw new LedgerError(`${path}: invalid front matter`);
  return {
    path,
    text,
    issue: Number(fm.value.data.issue),
    title: String(fm.value.data.title),
    digest: createHash('sha256').update(bytes).digest('hex'),
    protectedPaths: fm.value.data.protected_paths as string[],
  };
}

export function armed(root: string): boolean {
  const file = join(root, 'factory.yaml');
  rejectSymlinks(file);
  try {
    const text = readFileSync(file, 'utf8');
    return parse(text)?.armed === true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new LedgerError(`${file}: cannot load factory configuration`, 2);
  }
}

export function git(root: string, args: string[]): string {
  const result = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new LedgerError(`git ${args[0]} failed`, 2);
  return result.stdout;
}

export function changedPaths(root: string, base: string, sha: string): string[] {
  const ancestor = spawnSync(
    'git',
    ['--no-replace-objects', 'merge-base', '--is-ancestor', base, sha],
    { cwd: root },
  );
  if (ancestor.status !== 0)
    throw new LedgerError('implementation HEAD must descend from assignment base');
  const range = `${base}..${sha}`;
  const finalPaths = git(root, [
    'diff',
    '--name-only',
    '--no-renames',
    '--ignore-submodules=none',
    '-z',
    base,
    sha,
    '--',
  ]);
  const historyPaths = git(root, [
    'log',
    '--format=',
    '--name-only',
    '--no-renames',
    '--ignore-submodules=none',
    '-m',
    '-z',
    range,
    '--',
  ]);
  return [...new Set([...finalPaths.split('\0'), ...historyPaths.split('\0')].filter(Boolean))];
}
