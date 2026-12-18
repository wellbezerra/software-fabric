import { describe, expect, it } from 'vitest';
import {
  createRepo,
  type JsonObject,
  outputLines,
  readRepoRuleset,
  removeRepo,
  runScript,
  withoutCheck,
  writeLiveFile,
} from './support.ts';

const SCRIPT = 'scripts/protection.ts';

describe('AC5: protection drift is reported field by field', () => {
  const develop = readRepoRuleset('develop');
  const main = readRepoRuleset('main');

  it('reports the missing commits check on develop as one line and exits 1', () => {
    const dir = createRepo();
    try {
      const live: JsonObject[] = [withoutCheck(develop, 'commits'), structuredClone(main)];
      const file = writeLiveFile(dir, 'live-drift.json', live);
      const result = runScript(dir, SCRIPT, ['check', '--live', file]);
      expect(result.status).toBe(1);
      const lines = outputLines(result.output);
      expect(lines).toHaveLength(1);
      const [line] = lines;
      expect(line).toMatch(/develop/);
      expect(line).toMatch(/commits/);
      expect(line).not.toMatch(/main/);
    } finally {
      removeRepo(dir);
    }
  });

  it('exits 0 when the live rulesets match the repository files', () => {
    const dir = createRepo();
    try {
      const live: JsonObject[] = [structuredClone(develop), structuredClone(main)];
      const file = writeLiveFile(dir, 'live-match.json', live);
      const result = runScript(dir, SCRIPT, ['check', '--live', file]);
      expect(result.status).toBe(0);
    } finally {
      removeRepo(dir);
    }
  });
});
