import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedAssignment,
  attempt,
  cleanup,
  cli,
  fakeLauncher,
  fixture,
  LEDGER,
  records,
  SPEC,
} from './support.ts';

describe('SPEC-014 run: record, failures and usage', () => {
  afterEach(cleanup);

  it('AC6: writes one run record with usage, cost and session, and exits 0 for a valid result', async () => {
    const { fx, packet } = await armedAssignment();
    const { launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    const recs = await records(fx);
    expect(recs).toHaveLength(1);
    const [record] = recs;
    expect(record).toMatchObject({
      schema: 'run-record.v1',
      spec: SPEC,
      role: 'implementer',
      tool: 'claude',
      model: packet.model,
      exit_status: 0,
      outcome: 'ok',
      failure: null,
      session_id: 'fixture-session-1',
      input_tokens: 100,
      output_tokens: 20,
      cost_usd: 0.0123,
      result_exists: true,
      result_valid: true,
    });
    expect(record?.started_at).toEqual(expect.any(String));
    expect(record?.ended_at).toEqual(expect.any(String));
    expect(outcome.data).toMatchObject({ outcome: 'ok', result_valid: true });
  }, 10_000);

  it('AC6: exits 1 and records an invalid result', async () => {
    const { fx, packet } = await armedAssignment();
    const { launcher } = fakeLauncher(fx, packet, { result: 'invalid' });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', result_exists: true, result_valid: false });
  }, 10_000);

  it('AC6: exits 1 and records a missing result', async () => {
    const { fx, packet } = await armedAssignment();
    const { launcher } = fakeLauncher(fx, packet, { result: 'none' });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', result_exists: false, result_valid: false });
  }, 10_000);

  it('AC7: fails a missing claude binary with a diagnostic, a failed record and an unchanged ledger', async () => {
    const { fx, packet } = await armedAssignment();
    const ledgerBefore = await readFile(join(fx.dir, LEDGER), 'utf8');
    const { launcher } = fakeLauncher(fx, packet, {
      exitCode: null,
      spawnError: 'ENOENT',
      result: 'none',
    });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode ?? 1).toBe(1);
    expect(outcome.diagnostic.length).toBeGreaterThan(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', exit_status: null });
    expect(record?.failure).toEqual(expect.any(String));
    expect(await readFile(join(fx.dir, LEDGER), 'utf8')).toBe(ledgerBefore);
  }, 10_000);

  it('AC7: fails a non-zero exit with the exit status in the record', async () => {
    const { fx, packet } = await armedAssignment();
    const ledgerBefore = await readFile(join(fx.dir, LEDGER), 'utf8');
    const { launcher } = fakeLauncher(fx, packet, { exitCode: 2, stderr: 'boom', result: 'none' });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', exit_status: 2 });
    expect(record?.failure).toEqual(expect.any(String));
    expect(await readFile(join(fx.dir, LEDGER), 'utf8')).toBe(ledgerBefore);
  }, 10_000);

  it('AC7: fails unparsable output with a failed record', async () => {
    const { fx, packet } = await armedAssignment();
    const ledgerBefore = await readFile(join(fx.dir, LEDGER), 'utf8');
    const { launcher } = fakeLauncher(fx, packet, { stdout: 'not json at all', result: 'valid' });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.diagnostic.length).toBeGreaterThan(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed', session_id: null });
    expect(record?.failure).toEqual(expect.any(String));
    expect(await readFile(join(fx.dir, LEDGER), 'utf8')).toBe(ledgerBefore);
  }, 10_000);

  it('AC7: kills an exceeded session, honours --timeout-minutes and fails with a record', async () => {
    const { fx, packet } = await armedAssignment();
    const ledgerBefore = await readFile(join(fx.dir, LEDGER), 'utf8');
    const { calls, launcher } = fakeLauncher(fx, packet, {
      timedOut: true,
      exitCode: null,
      result: 'none',
    });
    const outcome = await attempt(
      fx,
      ['implementer', SPEC, '--tool', 'claude', '--timeout-minutes', '2'],
      launcher,
    );
    expect(calls[0]?.timeoutMs).toBe(120_000);
    expect(outcome.exitCode).toBe(1);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'failed' });
    expect(record?.failure).toEqual(expect.any(String));
    expect(await readFile(join(fx.dir, LEDGER), 'utf8')).toBe(ledgerBefore);
  }, 10_000);

  it('AC8: exits 2 with a named problem for an unknown role, a malformed spec id and a missing tool', async () => {
    const fx = await fixture();
    const unknownRole = await cli(fx, ['run', 'bogus', SPEC, '--tool', 'claude']);
    expect(unknownRole.code).toBe(2);
    expect(unknownRole.stderr).toMatch(/bogus/);
    const malformed = await cli(fx, ['run', 'implementer', 'SPEC-14', '--tool', 'claude']);
    expect(malformed.code).toBe(2);
    expect(malformed.stderr).toMatch(/SPEC-NNN|SPEC-14/);
    const missingTool = await cli(fx, ['run', 'implementer', SPEC]);
    expect(missingTool.code).toBe(2);
    expect(missingTool.stderr).toMatch(/tool/);
  }, 10_000);

  it('AC8: reports --tool codex as unsupported with exit 2 and starts nothing', async () => {
    const fx = await fixture();
    const codex = await cli(fx, ['run', 'implementer', SPEC, '--tool', 'codex']);
    expect(codex.code).toBe(2);
    expect(codex.stderr).toMatch(/codex/);
    expect(codex.stderr).toMatch(/unsupported/i);
    const { calls, launcher } = fakeLauncher(fx, {
      spec: SPEC,
      role: 'implementer',
      model: '',
      base_sha: '',
      result_path: '',
      writes: [],
      reads: [],
    });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.refused).toBe(true);
    expect(calls).toHaveLength(0);
  }, 10_000);
});
