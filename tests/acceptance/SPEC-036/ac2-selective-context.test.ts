import { statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalFields,
  checkpointRel,
  ledgerRel,
  readText,
  repoRoot,
  runContext,
  specId,
} from './support.ts';

const sentinelWords = ['notes', 'armed', 'credential', 'prompt', 'result', 'secret'];

function projection(stdout: string): Record<string, unknown> {
  return JSON.parse(stdout) as Record<string, unknown>;
}

function expectedSubset(full: Record<string, unknown>, fields: string[]): string {
  const ordered: Record<string, unknown> = {};
  for (const field of canonicalFields) {
    if (fields.includes(field)) ordered[field] = full[field];
  }
  return `${JSON.stringify(ordered)}\n`;
}

describe('AC2: selective context', () => {
  it('emits every canonical field by default, in canonical order, exiting 0', () => {
    const result = runContext([specId]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.endsWith('\n')).toBe(true);
    expect(Object.keys(projection(result.stdout))).toEqual([...canonicalFields]);
  });

  it('emits exactly the requested fields in canonical order when a subset is selected', () => {
    const full = projection(runContext([specId]).stdout);
    const result = runContext([specId, '--fields', 'tip,state']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(expectedSubset(full, ['state', 'tip']));
  });

  it('emits a single requested field without any other key', () => {
    const full = projection(runContext([specId]).stdout);
    const result = runContext([specId, '--fields', 'round']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(expectedSubset(full, ['round']));
  });

  it('never emits sentinel or free-text keys', () => {
    const outputs = [
      runContext([specId]).stdout,
      runContext([specId, '--fields', 'state,tip,ts']).stdout,
    ];
    for (const stdout of outputs) {
      const keys = Object.keys(projection(stdout));
      for (const word of sentinelWords) {
        expect(keys.some((key) => key.includes(word))).toBe(false);
        expect(stdout.toLowerCase()).not.toContain(`"${word}"`);
      }
    }
  });

  it('changes no files in the repository', () => {
    const ledgerBefore = readText(join(repoRoot, ledgerRel));
    const checkpointBefore = readText(join(repoRoot, checkpointRel));
    const checkpointMtime = statSync(join(repoRoot, checkpointRel)).mtimeMs;

    runContext([specId]);
    runContext([specId, '--fields', 'tip,state']);

    expect(readText(join(repoRoot, ledgerRel))).toBe(ledgerBefore);
    expect(readText(join(repoRoot, checkpointRel))).toBe(checkpointBefore);
    expect(statSync(join(repoRoot, checkpointRel)).mtimeMs).toBe(checkpointMtime);
  });
});
