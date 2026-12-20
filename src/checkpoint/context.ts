import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LedgerError } from '../ledger/index.ts';
import { snapshot } from '../workflow/index.ts';
import { type CheckpointField, checkpointFields, project } from './index.ts';

/** Parses `SPEC-NNN [--fields a,b]`; every problem is a usage error (exit 2). */
export function parseContextArgs(args: string[]): { id: string; fields: CheckpointField[] } {
  const usage = (why: string): never => {
    throw new LedgerError(
      `${why}\nusage: factory context SPEC-NNN [--fields ${checkpointFields.join(',')}]`,
      2,
    );
  };
  const [id, ...rest] = args;
  if (!id || !/^SPEC-\d{3}$/.test(id)) return usage('expected SPEC-NNN');
  if (rest.length === 0) return { id, fields: [...checkpointFields] };
  if (rest[0] !== '--fields') return usage(`unexpected argument: ${rest[0]}`);
  if (rest.length > 2) return usage(`unexpected argument: ${rest[2]}`);
  const value = rest[1];
  if (value === undefined || value === '') return usage('--fields needs a list of field names');
  const seen = new Set<string>();
  for (const name of value.split(',')) {
    if (!(checkpointFields as readonly string[]).includes(name))
      return usage(`unknown field: ${name === '' ? '(empty)' : name}`);
    if (seen.has(name)) return usage(`duplicate field: ${name}`);
    seen.add(name);
  }
  return { id, fields: checkpointFields.filter((field) => seen.has(field)) };
}

/**
 * Runs `factory context`. It verifies the ledger on every call and derives the output from it; a
 * checkpoint file is never trusted and nothing is written. Argument errors exit 2; any history
 * error exits 1 with empty stdout.
 */
export function contextCommand(root: string, args: string[]): string {
  const { id, fields } = parseContextArgs(args);
  try {
    if (!existsSync(join(root, 'docs/ledger', `${id}.jsonl`)))
      throw new LedgerError(`${id}: no ledger`);
    const { events, tip } = snapshot(root, id);
    const checkpoint = project(events, tip);
    return `${JSON.stringify(Object.fromEntries(fields.map((f) => [f, checkpoint[f]])))}\n`;
  } catch (error) {
    throw new LedgerError((error as Error).message, 1);
  }
}
