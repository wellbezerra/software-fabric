import { afterEach, describe, expect, it } from 'vitest';
import { armedPacket, attempt, cleanup, fakeCodex, records, SPEC } from './support.ts';

describe('SPEC-016 Codex: write policy', () => {
  afterEach(cleanup);

  it('AC3: passes sessions whose changes stay inside the writes globs, committed or not', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { launcher } = fakeCodex(fx, packet, {
      edits: [
        { path: 'src/inside-uncommitted.txt', commit: false },
        { path: 'src/inside-committed.txt', commit: true },
      ],
    });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'ok', write_violations: [], result_valid: true });
  }, 10_000);

  it('AC3: exits 1 and lists every outside path, committed and uncommitted, in the record', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { launcher } = fakeCodex(fx, packet, {
      edits: [
        { path: 'src/inside.txt', commit: true },
        { path: 'docs/outside-committed.txt', commit: true },
        { path: 'notes/outside-uncommitted.txt', commit: false },
      ],
    });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record?.outcome).toBe('failed');
    expect(record?.write_violations).toEqual(
      expect.arrayContaining(['docs/outside-committed.txt', 'notes/outside-uncommitted.txt']),
    );
    expect(record?.write_violations).not.toContain('src/inside.txt');
    expect(outcome.diagnostic).toContain('docs/outside-committed.txt');
  }, 10_000);
});
