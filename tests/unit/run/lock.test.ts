import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { acquireSpecLock } from '../../../src/run/lock.ts';

let root: string;
const clock = () => new Date('2026-12-19T10:00:00Z');
const lockFile = () => join(root, '.factory/locks/SPEC-009.lock');
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'factory-lock-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);
  return child.pid;
}

it('creates the lock with pid and start time and removes it on release', () => {
  const release = acquireSpecLock(root, 'SPEC-009', clock);
  expect(JSON.parse(readFileSync(lockFile(), 'utf8'))).toEqual({
    pid: process.pid,
    started_at: '2026-12-19T10:00:00.000Z',
  });
  release();
  expect(existsSync(lockFile())).toBe(false);
});

it('refuses a second holder with exit 1, naming the lock', () => {
  const release = acquireSpecLock(root, 'SPEC-009', clock);
  expect(() => acquireSpecLock(root, 'SPEC-009', clock)).toThrow(/SPEC-009\.lock/);
  try {
    acquireSpecLock(root, 'SPEC-009', clock);
  } catch (error) {
    expect((error as { exitCode: number }).exitCode).toBe(1);
  }
  release();
  acquireSpecLock(root, 'SPEC-009', clock)();
});

it('locks per spec', () => {
  const release = acquireSpecLock(root, 'SPEC-009', clock);
  acquireSpecLock(root, 'SPEC-010', clock)();
  release();
});

it('reclaims a lock whose pid no longer exists', () => {
  mkdirSync(join(root, '.factory/locks'), { recursive: true });
  writeFileSync(lockFile(), JSON.stringify({ pid: deadPid(), started_at: 'old' }));
  const release = acquireSpecLock(root, 'SPEC-009', clock);
  expect(JSON.parse(readFileSync(lockFile(), 'utf8')).pid).toBe(process.pid);
  release();
});

it('refuses an unreadable lock instead of taking it', () => {
  mkdirSync(join(root, '.factory/locks'), { recursive: true });
  writeFileSync(lockFile(), '');
  expect(() => acquireSpecLock(root, 'SPEC-009', clock)).toThrow(/unreadable/);
});

it('does not remove a lock that another run took', () => {
  const release = acquireSpecLock(root, 'SPEC-009', clock);
  writeFileSync(lockFile(), JSON.stringify({ pid: process.pid + 1, started_at: 'other' }));
  release();
  expect(existsSync(lockFile())).toBe(true);
});

it('leaves a live lock written by another run untouched when refusing', () => {
  mkdirSync(join(root, '.factory/locks'), { recursive: true });
  const other = JSON.stringify({ pid: process.pid, started_at: 'third' });
  writeFileSync(lockFile(), other);
  expect(() => acquireSpecLock(root, 'SPEC-009', clock)).toThrow(/SPEC-009\.lock/);
  expect(readFileSync(lockFile(), 'utf8')).toBe(other);
});
