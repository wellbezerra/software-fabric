import { afterEach, describe, expect, it } from 'vitest';
import {
  armedPacket,
  attempt,
  cleanup,
  codexStream,
  fakeCodex,
  ledgerText,
  records,
  SPEC,
} from './support.ts';

const ARGS = ['implementer', SPEC, '--tool', 'codex'];

describe('SPEC-016 Codex: failures', () => {
  afterEach(cleanup);

  it('AC6: fails a missing codex binary with a diagnostic, a failed record and an unchanged ledger', async () => {
    const { fx, packet } = await armedPacket('openai');
    const before = await ledgerText(fx);
    const { launcher } = fakeCodex(fx, packet, {
      exitCode: null,
      spawnError: 'ENOENT',
      stdout: '',
      result: 'none',
    });
    const outcome = await attempt(fx, ARGS, launcher);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.diagnostic).toMatch(/codex/i);
    const [record] = await records(fx);
    expect(record).toMatchObject({ tool: 'codex', outcome: 'failed', exit_status: null });
    expect(await ledgerText(fx)).toBe(before);
    expect(await ledgerText(fx)).not.toBe('');
  }, 10_000);

  it('AC6: fails a non-zero exit with its status in the record and an unchanged ledger', async () => {
    const { fx, packet } = await armedPacket('openai');
    const before = await ledgerText(fx);
    const { launcher } = fakeCodex(fx, packet, { exitCode: 2, stderr: 'boom', result: 'none' });
    const outcome = await attempt(fx, ARGS, launcher);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', exit_status: 2 });
    expect(record?.failure).toEqual(expect.any(String));
    expect(await ledgerText(fx)).toBe(before);
  }, 10_000);

  it('AC6: fails a stream without turn.completed with a specific diagnostic', async () => {
    const { fx, packet } = await armedPacket('openai');
    const before = await ledgerText(fx);
    const stream = codexStream([]);
    const { launcher } = fakeCodex(fx, packet, { stdout: stream, result: 'valid' });
    const outcome = await attempt(fx, ARGS, launcher);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.diagnostic).toMatch(/turn\.completed/);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', session_id: 't1' });
    expect(await ledgerText(fx)).toBe(before);
  }, 10_000);

  it('AC6: kills an exceeded session with the two-minute limit and fails with a record', async () => {
    const { fx, packet } = await armedPacket('openai');
    const before = await ledgerText(fx);
    const { calls, launcher } = fakeCodex(fx, packet, {
      timedOut: true,
      exitCode: null,
      result: 'none',
    });
    const outcome = await attempt(fx, [...ARGS, '--timeout-minutes', '2'], launcher);
    expect(calls[0]?.timeoutMs).toBe(120_000);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed' });
    expect(await ledgerText(fx)).toBe(before);
  }, 10_000);
});
