import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { LedgerError } from '../ledger/index.ts';

interface Holder {
  pid: number;
  started_at: string;
}

function readHolder(file: string): Holder | null {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<Holder> | null;
    return typeof value?.pid === 'number' && Number.isInteger(value.pid) && value.pid > 0
      ? { pid: value.pid, started_at: String(value.started_at) }
      : null;
  } catch {
    return null;
  }
}

/** True when no process has this pid (`process.kill(pid, 0)` gives ESRCH). */
function gone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/**
 * Takes the exclusive per-spec run lock `.factory/locks/SPEC-NNN.lock`, created with O_EXCL and
 * holding `{pid, started_at}`. A second holder refuses with exit 1 naming the lock; a lock whose pid
 * no longer exists is reclaimed. Returns the release function, which removes only its own lock.
 */
export function acquireSpecLock(root: string, id: string, now: () => Date): () => void {
  const dir = join(root, '.factory/locks');
  const file = join(dir, `${id}.lock`);
  mkdirSync(dir, { recursive: true });
  const mine: Holder = { pid: process.pid, started_at: now().toISOString() };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(file, 'wx');
      try {
        writeSync(fd, `${JSON.stringify(mine)}\n`);
      } finally {
        closeSync(fd);
      }
      return () => {
        const current = readHolder(file);
        if (current?.pid === mine.pid && current.started_at === mine.started_at)
          rmSync(file, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const holder = readHolder(file);
    if (holder === null)
      throw new LedgerError(
        `${id}: lock ${file} exists and is unreadable; remove it if no run is active`,
        1,
      );
    if (!gone(holder.pid))
      throw new LedgerError(
        `${id}: another run holds the lock ${file} (pid ${holder.pid}, since ${holder.started_at})`,
        1,
      );
    // Stale: move it aside, and put it back if a live run took the name in the meantime.
    const aside = `${file}.stale-${process.pid}-${attempt}`;
    try {
      renameSync(file, aside);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    const moved = readHolder(aside);
    if (moved?.pid !== holder.pid) {
      // link fails with EEXIST instead of overwriting a third contender's lock.
      try {
        linkSync(aside, file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      rmSync(aside, { force: true });
      throw new LedgerError(`${id}: another run holds the lock ${file}`, 1);
    }
    rmSync(aside, { force: true });
  }
  throw new LedgerError(`${id}: cannot take the lock ${file}`, 1);
}
