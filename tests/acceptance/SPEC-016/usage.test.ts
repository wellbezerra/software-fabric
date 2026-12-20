import { afterEach, describe, expect, it } from 'vitest';
import {
  armedPacket,
  attempt,
  cleanup,
  cli,
  codexStream,
  fakeCodex,
  LAST_USAGE,
  MODEL,
  records,
  SPEC,
} from './support.ts';

/** Prices per million tokens for the packet model, with or without a cached input price. */
function pricesYaml(cached: boolean): string {
  return [
    'armed: true',
    'prices:',
    `  ${MODEL}:`,
    '    input_usd_per_mtok: 2',
    '    output_usd_per_mtok: 8',
    ...(cached ? ['    cached_input_usd_per_mtok: 0.5'] : []),
    '',
  ].join('\n');
}

// The first turn is smaller, so a record that reads the first turn fails.
const TWO_TURNS = codexStream([
  { input_tokens: 50, cached_input_tokens: 0, output_tokens: 5 },
  LAST_USAGE,
]);

describe('SPEC-016 Codex: usage and cost', () => {
  afterEach(cleanup);

  it('AC4: records the thread id, the last turn tokens and the cost with a cached price', async () => {
    const { fx, packet } = await armedPacket('openai', pricesYaml(true));
    const { launcher } = fakeCodex(fx, packet, { stdout: TWO_TURNS });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.exitCode).toBe(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({
      schema: 'run-record.v1',
      spec: SPEC,
      role: 'implementer',
      tool: 'codex',
      model: MODEL,
      exit_status: 0,
      outcome: 'ok',
      session_id: 't1',
      input_tokens: 1000,
      cached_input_tokens: 400,
      output_tokens: 200,
    });
    // (600 * 2 + 400 * 0.5 + 200 * 8) / 1e6
    expect(record?.cost_usd).toBeCloseTo(0.003, 9);
  }, 10_000);

  it('AC4: charges cached input at the input price when no cached price is set', async () => {
    const { fx, packet } = await armedPacket('openai', pricesYaml(false));
    const { launcher } = fakeCodex(fx, packet, { stdout: TWO_TURNS });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.exitCode).toBe(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({ tool: 'codex', session_id: 't1', cached_input_tokens: 400 });
    // (1000 * 2 + 200 * 8) / 1e6
    expect(record?.cost_usd).toBeCloseTo(0.0036, 9);
  }, 10_000);

  it('AC4: writes a null cost without a price, counted as unmeasured by the budget', async () => {
    const { fx, packet } = await armedPacket('openai');
    const { launcher } = fakeCodex(fx, packet, { stdout: TWO_TURNS });
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'codex'], launcher);
    expect(outcome.exitCode).toBe(0);
    const [record] = await records(fx);
    expect(record).toMatchObject({ outcome: 'ok', cost_usd: null, input_tokens: 1000 });
    const budget = await cli(fx, ['budget', SPEC]);
    expect(budget.code).toBe(0);
    expect(JSON.parse(budget.stdout)).toMatchObject({ unmeasured_runs: 1 });
  }, 10_000);
});
