import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Remembers the bytes of a factory-owned file, or its absence. `restore` puts them back and returns
 * true when the file had changed.
 */
export function guardFile(file: string, active: boolean): { restore: () => boolean; had: boolean } {
  const read = () => (existsSync(file) ? readFileSync(file) : null);
  const before = active ? read() : null;
  return {
    had: before !== null,
    restore: () => {
      if (!active) return false;
      const now = read();
      const changed = now === null || before === null ? now !== before : !now.equals(before);
      if (changed) {
        if (before !== null) writeFileSync(file, before);
        else rmSync(file, { force: true });
      }
      return changed;
    },
  };
}
