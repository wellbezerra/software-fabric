// A checkpoint is a disposable projection of the verified ledger. Only the factory writes it.
// This module imports nothing from the ledger, which publishes through it.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const checkpointFields = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
export type CheckpointField = (typeof checkpointFields)[number];

export interface Checkpoint {
  schema: 'checkpoint.v1';
  spec: string;
  issue: number;
  state: string;
  tip: string;
  round: number | null;
  ts: string;
}

interface EventLike {
  spec: string;
  issue: number;
  to: string;
  ts: string;
  round?: number;
}

export const checkpointPath = (spec: string): string => `docs/checkpoints/${spec}.json`;

/** Projects verified history: same spec, issue, state, tip and round as status, plus the last ts. */
export function project(events: readonly EventLike[], tip: string): Checkpoint {
  const last = events.at(-1);
  if (!last) throw new Error('cannot project an empty history');
  return {
    schema: 'checkpoint.v1',
    spec: last.spec,
    issue: last.issue,
    state: last.to,
    tip,
    round: events.findLast((event) => event.round !== undefined)?.round ?? null,
    ts: last.ts,
  };
}

/** Projections of every verified prefix of the ledger, one per event, tips hashed from the raw lines. */
export function projectPrefixes(events: readonly EventLike[], bytes: Buffer): Checkpoint[] {
  const lines = bytes.toString('utf8').split('\n');
  return events.map((_, index) =>
    project(
      events.slice(0, index + 1),
      createHash('sha256')
        .update(lines[index] ?? '')
        .digest('hex'),
    ),
  );
}

export function serialize(checkpoint: Checkpoint): string {
  return `${JSON.stringify(checkpoint)}\n`;
}

function missing(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

/** Throws when any part of the checkpoint path, or its temporary file, is a symbolic link. */
export function rejectUnsafePath(root: string, spec: string): void {
  const file = join(root, checkpointPath(spec));
  for (const path of [join(root, 'docs'), dirname(file), file, `${file}.tmp`]) {
    if (!missing(path) && lstatSync(path).isSymbolicLink())
      throw new Error(`${path}: symbolic links are refused`);
  }
}

/** Replaces the checkpoint atomically, with a temporary file in the same directory. */
export function publish(root: string, checkpoint: Checkpoint): void {
  const file = join(root, checkpointPath(checkpoint.spec));
  const temp = `${file}.tmp`;
  mkdirSync(dirname(file), { recursive: true });
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, serialize(checkpoint), { flag: 'wx', flush: true });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
