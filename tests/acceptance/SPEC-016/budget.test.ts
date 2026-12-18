import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedPacket,
  attempt,
  cleanup,
  codexStream,
  fakeCodex,
  ledgerText,
  MODEL,
  SPEC,
} from './support.ts';

const ARGS = ['implementer', SPEC, '--tool', 'codex'];

/** A factory.yaml with a factory-high ceiling of `ceiling` USD and a price of 10 USD per million tokens. */
function ceilingYaml(ceiling: number): string {
  return [
    'armed: true',
    'budgets:',
    '  factory:',
    `    low: ${ceiling}`,
    `    medium: ${ceiling}`,
    `    high: ${ceiling}`,
    'prices:',
    `  ${MODEL}:`,
    '    input_usd_per_mtok: 10',
    '    output_usd_per_mtok: 10',
    '',
  ].join('\n');
}

describe('SPEC-016 Codex: budget', () => {
  afterEach(cleanup);

  it('AC7: refuses a codex run before any session when priced records reach the ceiling', async () => {
    const { fx, packet } = await armedPacket('openai', ceilingYaml(0.5));
    const dir = join(fx.dir, '.factory/runs', SPEC);
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, `${'0'.repeat(40)}-20260101T000000Z-abcd-implementer.json`),
      JSON.stringify({
        schema: 'run-record.v1',
        spec: SPEC,
        role: 'implementer',
        tool: 'codex',
        model: MODEL,
        tip: '0'.repeat(40),
        started_at: '2026-01-01T00:00:00.000Z',
        ended_at: '2026-01-01T00:00:01.000Z',
        exit_status: 0,
        outcome: 'ok',
        failure: null,
        session_id: 't0',
        input_tokens: 100,
        cached_input_tokens: 0,
        output_tokens: 10,
        cost_usd: 0.6,
        write_violations: [],
        telemetry: false,
        result_exists: true,
        result_valid: true,
      }),
    );
    const { calls, launcher } = fakeCodex(fx, packet);
    const outcome = await attempt(fx, ARGS, launcher);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(0);
  }, 10_000);

  it('AC7: blocks the ledger when a codex session crosses the ceiling, then refuses the next run', async () => {
    const { fx, packet } = await armedPacket('openai', ceilingYaml(0.5));
    const crossing = codexStream([
      { input_tokens: 100_000, cached_input_tokens: 0, output_tokens: 0 },
    ]);
    const { calls, launcher } = fakeCodex(fx, packet, { stdout: crossing });
    const first = await attempt(fx, ARGS, launcher);
    expect(first.refused).toBe(false);
    expect(first.exitCode).toBe(1);
    expect(first.outcome?.blocked).toBe(true);
    expect(calls).toHaveLength(1);
    const ledger = await ledgerText(fx);
    expect(ledger).toContain('blocked');
    expect(ledger).toContain('budget');
    const second = await attempt(fx, ARGS, launcher);
    expect(second.refused || second.exitCode === 1).toBe(true);
    expect(calls).toHaveLength(1);
  }, 10_000);
});
