import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkpointRel,
  fixtureWithLedger,
  ledgerRel,
  readText,
  repoRoot,
  runContext,
  specId,
} from './support.ts';

const zeroTip = '0'.repeat(64);

function writeAt(root: string, rel: string, content: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
}

describe('AC3: missing or untrusted state', () => {
  const canonical = runContext([specId]);

  it('returns the canonical projection with no checkpoint file present', () => {
    const dir = fixtureWithLedger('missing');
    const result = runContext([specId], dir);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(canonical.stdout);
    expect(existsSync(join(dir, checkpointRel))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  for (const [label, content] of [
    ['malformed JSON', '{not json'],
    [
      'forged state and tip',
      JSON.stringify({
        schema: 'checkpoint.v1',
        spec: specId,
        issue: 25,
        state: 'merged',
        tip: zeroTip,
        round: null,
        ts: '2000-01-01T00:00:00.000Z',
      }),
    ],
    [
      'stale tip from an earlier batch',
      JSON.stringify({
        schema: 'checkpoint.v1',
        spec: specId,
        issue: 25,
        state: 'draft',
        tip: zeroTip,
        round: null,
        ts: '2000-01-01T00:00:00.000Z',
      }),
    ],
  ] as const) {
    it(`returns the canonical projection for a ${label} checkpoint and writes nothing`, () => {
      const dir = fixtureWithLedger(label.replace(/\W+/g, '-'));
      writeAt(dir, checkpointRel, content);
      const before = readText(join(dir, checkpointRel));

      const result = runContext([specId], dir);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(canonical.stdout);
      expect(readText(join(dir, checkpointRel))).toBe(before);
      rmSync(dir, { recursive: true, force: true });
    });
  }

  it('fails with no stdout when the history is corrupt, even with a valid checkpoint', () => {
    const dir = fixtureWithLedger('corrupt');
    writeAt(dir, ledgerRel, `${readText(join(repoRoot, ledgerRel))}{corrupt line\n`);
    writeAt(dir, checkpointRel, canonical.stdout);

    const result = runContext([specId], dir);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim().length).toBeGreaterThan(0);
    rmSync(dir, { recursive: true, force: true });
  });
});
