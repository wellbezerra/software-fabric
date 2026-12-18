import { afterEach, describe, expect, it } from 'vitest';
import type { LaunchSpec, TraceRequest } from '../../../src/run/types.ts';
import {
  armedPacket,
  cleanup,
  fakeCodex,
  INGEST_VALUE,
  ingestFile,
  MODEL,
  persistedText,
  records,
  runWith,
  SPEC,
  startCollector,
} from './support.ts';

const ARGS = ['implementer', SPEC, '--tool', 'codex'];

/** The child must not see the ingest value, nor any LangWatch or OTEL variable. */
function childEnvIsClean(call: LaunchSpec | undefined): void {
  const env = call?.env ?? {};
  expect(Object.values(env).join('\n')).not.toContain(INGEST_VALUE);
  for (const name of Object.keys(env)) {
    expect(name.startsWith('LANGWATCH_')).toBe(false);
    expect(name.startsWith('OTEL_')).toBe(false);
  }
}

describe('SPEC-016 Codex: telemetry export', () => {
  afterEach(cleanup);

  it('AC5: posts one span with the factory attributes and the bearer header, and keeps the ingest value out', async () => {
    const collector = await startCollector(200);
    try {
      const { fx, packet } = await armedPacket('openai');
      const keyPath = await ingestFile(fx);
      const { calls, launcher } = fakeCodex(fx, packet);
      const outcome = await runWith(fx, ARGS, launcher, {
        env: { LANGWATCH_OTEL_ENDPOINT: collector.url, LANGWATCH_INGEST_KEY_FILE: keyPath },
      });
      expect(outcome.exitCode).toBe(0);
      expect(collector.requests).toHaveLength(1);
      const [request] = collector.requests;
      expect(request?.path).toBe('/api/otel/v1/traces');
      expect(request?.authorization).toBe(`Bearer ${INGEST_VALUE}`);
      for (const attribute of ['factory.spec', 'factory.role', 'factory.tool', 'factory.model']) {
        expect(request?.body).toContain(attribute);
      }
      expect(request?.body).toContain(MODEL);
      expect(request?.body).toContain('codex');
      childEnvIsClean(calls[0]);
      expect(calls[0]?.args.join(' ')).not.toContain(INGEST_VALUE);
      expect(await persistedText(fx)).not.toContain(INGEST_VALUE);
      expect(JSON.stringify(outcome.data)).not.toContain(INGEST_VALUE);
      expect(outcome.diagnostic ?? '').not.toContain(INGEST_VALUE);
      const [record] = await records(fx);
      expect(record?.telemetry).toBe(true);
    } finally {
      await collector.close();
    }
  }, 10_000);

  it('AC5: exports nothing when the endpoint is unset or blank', async () => {
    const { fx, packet } = await armedPacket('openai');
    const posted: TraceRequest[] = [];
    const exporter = async (request: TraceRequest) => {
      posted.push(request);
    };
    const { calls, launcher } = fakeCodex(fx, packet);
    const unset = await runWith(fx, ARGS, launcher, { exporter });
    expect(unset.exitCode).toBe(0);
    const blank = await runWith(fx, ARGS, launcher, {
      exporter,
      env: { LANGWATCH_OTEL_ENDPOINT: '   ' },
    });
    expect(blank.exitCode).toBe(0);
    expect(posted).toHaveLength(0);
    expect(calls).toHaveLength(2);
    childEnvIsClean(calls[0]);
    expect((await records(fx)).every((record) => record.telemetry === false)).toBe(true);
  }, 10_000);

  it('AC5: a failing collector only warns and leaves the outcome unchanged', async () => {
    const collector = await startCollector(500);
    try {
      const { fx, packet } = await armedPacket('openai');
      const keyPath = await ingestFile(fx);
      const { launcher } = fakeCodex(fx, packet);
      const outcome = await runWith(fx, ARGS, launcher, {
        env: { LANGWATCH_OTEL_ENDPOINT: collector.url, LANGWATCH_INGEST_KEY_FILE: keyPath },
      });
      expect(collector.requests).toHaveLength(1);
      expect(outcome.exitCode).toBe(0);
      expect(outcome.warnings.length).toBeGreaterThan(0);
      expect(outcome.warnings.join('\n')).not.toContain(INGEST_VALUE);
      const [record] = await records(fx);
      expect(record).toMatchObject({ outcome: 'ok', telemetry: true });
    } finally {
      await collector.close();
    }
  }, 10_000);
});
