import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedAssignment,
  attempt,
  cases,
  cleanup,
  ENDPOINT,
  execFileAsync,
  fakeLauncher,
  headersScript,
  INGEST_VALUE,
  OTHER_ENDPOINT,
  records,
  resourceAttributes,
  SPEC,
  settingsOf,
} from './support.ts';

describe('SPEC-014 run: telemetry on and off', () => {
  afterEach(cleanup);

  it('AC4: gives the child telemetry variables and keeps the ingest key out of arguments, environment, records and output', async () => {
    const { fx, packet } = await armedAssignment();
    const keyFile = join(fx.keyDir, 'langwatch-ingest.txt');
    await writeFile(keyFile, `${INGEST_VALUE}\n`);
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher, {
      LANGWATCH_OTEL_ENDPOINT: ENDPOINT,
      LANGWATCH_INGEST_KEY_FILE: keyFile,
    });
    expect(outcome.exitCode).toBe(0);
    const env = calls[0]?.env ?? {};
    expect(env.CLAUDE_CODE_ENABLE_TELEMETRY).toBe('1');
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBe(ENDPOINT);
    expect(resourceAttributes(env.OTEL_RESOURCE_ATTRIBUTES)).toMatchObject({
      'factory.spec': SPEC,
      'factory.role': 'implementer',
      'factory.tool': 'claude',
      'factory.model': packet.model,
    });
    const { data } = await settingsOf(fx);
    expect(data.otelHeadersHelper).toEqual(expect.any(String));
    const [record] = await records(fx);
    expect(record?.telemetry).toBe(true);
    const leaks = [
      JSON.stringify(calls[0]?.args ?? []),
      JSON.stringify(env),
      JSON.stringify(data),
      JSON.stringify(record ?? {}),
      outcome.diagnostic,
    ];
    for (const text of leaks) expect(text).not.toContain(INGEST_VALUE);
  }, 10_000);

  it('AC4: the headers helper returns the bearer only for the configured endpoint', async () => {
    const keyDir = await mkdtemp(join(tmpdir(), 'factory-spec014-helper-'));
    cases.push(keyDir);
    const keyFile = join(keyDir, 'langwatch-ingest.txt');
    await writeFile(keyFile, `${INGEST_VALUE}\n`);
    const helperEnv = (endpoint: string) => ({
      HOME: process.env.HOME ?? '',
      OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
      LANGWATCH_OTEL_ENDPOINT: ENDPOINT,
      LANGWATCH_INGEST_KEY_FILE: keyFile,
    });
    const run = (endpoint: string) =>
      execFileAsync(process.execPath, [headersScript], { env: helperEnv(endpoint), timeout: 8000 });
    const matching = await run(ENDPOINT);
    const headers = JSON.parse(matching.stdout) as Record<string, unknown>;
    expect(JSON.stringify(headers)).toContain(`Bearer ${INGEST_VALUE}`);
    const mismatched = await run(OTHER_ENDPOINT);
    expect(mismatched.stdout).not.toContain(INGEST_VALUE);
    expect(JSON.parse(mismatched.stdout)).toEqual({});
  }, 10_000);

  it('AC5: gives the child no telemetry variables when LANGWATCH_OTEL_ENDPOINT is unset', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.diagnostic).toBe('');
    const env = calls[0]?.env ?? {};
    expect(env).not.toHaveProperty('CLAUDE_CODE_ENABLE_TELEMETRY');
    expect(env).not.toHaveProperty('OTEL_EXPORTER_OTLP_ENDPOINT');
    expect(env).not.toHaveProperty('OTEL_RESOURCE_ATTRIBUTES');
    const { data } = await settingsOf(fx);
    expect(data.otelHeadersHelper).toBeUndefined();
    const [record] = await records(fx);
    expect(record?.telemetry).toBe(false);
  }, 10_000);

  it('AC5: treats a blank LANGWATCH_OTEL_ENDPOINT as off without an error', async () => {
    const { fx, packet } = await armedAssignment();
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher, {
      LANGWATCH_OTEL_ENDPOINT: '   ',
    });
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.diagnostic).toBe('');
    expect(calls[0]?.env).not.toHaveProperty('CLAUDE_CODE_ENABLE_TELEMETRY');
    expect(calls[0]?.env).not.toHaveProperty('OTEL_EXPORTER_OTLP_ENDPOINT');
  }, 10_000);
});
