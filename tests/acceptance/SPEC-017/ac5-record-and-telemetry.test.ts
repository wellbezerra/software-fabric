import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armedAssignment,
  attempt,
  records as claudeRecords,
  cleanup as cleanupClaude,
  ENDPOINT,
  fakeLauncher,
  INGEST_VALUE,
  resourceAttributes,
  SPEC as SPEC_014,
} from '../SPEC-014/support.ts';
import {
  armedPacket,
  cleanup as cleanupCodex,
  records as codexRecords,
  fakeCodex,
  ingestFile,
  runWith,
  startCollector,
} from '../SPEC-016/support.ts';
import { repoSkillBytes, sha256Hex, versionOf } from './support.ts';

const CODEX_ARGS = ['implementer', 'SPEC-016', '--tool', 'codex'];

/** The string value of the attribute `key` anywhere in an OTLP JSON payload. */
function attributeValue(node: unknown, key: string): string | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = attributeValue(item, key);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (record.key === key) {
      const value = record.value as { stringValue?: string } | undefined;
      return value?.stringValue;
    }
    for (const child of Object.values(record)) {
      const found = attributeValue(child, key);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

describe('SPEC-017 AC5: run record and telemetry', () => {
  afterEach(async () => {
    await cleanupClaude();
    await cleanupCodex();
  });

  it('AC5: the Claude run record holds the skill and the child gets factory.skill_version', async () => {
    const { fx, packet } = await armedAssignment();
    const keyFile = join(fx.keyDir, 'langwatch-ingest.txt');
    await writeFile(keyFile, `${INGEST_VALUE}\n`);
    const bytes = await repoSkillBytes('implementer');
    const version = versionOf(bytes.toString('utf8'));
    const { calls, launcher } = fakeLauncher(fx, packet);
    const outcome = await attempt(fx, ['implementer', SPEC_014, '--tool', 'claude'], launcher, {
      LANGWATCH_OTEL_ENDPOINT: ENDPOINT,
      LANGWATCH_INGEST_KEY_FILE: keyFile,
    });
    expect(outcome.exitCode).toBe(0);
    const env = calls[0]?.env ?? {};
    expect(resourceAttributes(env.OTEL_RESOURCE_ATTRIBUTES)).toMatchObject({
      'factory.skill_version': version,
    });
    const [record] = await claudeRecords(fx);
    expect(record?.skill).toEqual({
      name: 'implementer',
      version,
      sha256: sha256Hex(bytes),
    });
  }, 10_000);

  it('AC5: the Codex run record holds the skill and the exported span carries factory.skill_version', async () => {
    const collector = await startCollector(200);
    try {
      const { fx, packet } = await armedPacket('openai');
      const keyPath = await ingestFile(fx);
      const bytes = await repoSkillBytes('implementer');
      const version = versionOf(bytes.toString('utf8'));
      const { calls, launcher } = fakeCodex(fx, packet);
      const outcome = await runWith(fx, CODEX_ARGS, launcher, {
        env: { LANGWATCH_OTEL_ENDPOINT: collector.url, LANGWATCH_INGEST_KEY_FILE: keyPath },
      });
      expect(outcome.exitCode).toBe(0);
      expect(calls).toHaveLength(1);
      expect(collector.requests).toHaveLength(1);
      const payload = JSON.parse(collector.requests[0]?.body ?? '{}') as unknown;
      expect(attributeValue(payload, 'factory.skill_version')).toBe(version);
      const [record] = await codexRecords(fx);
      expect(record?.skill).toEqual({
        name: 'implementer',
        version,
        sha256: sha256Hex(bytes),
      });
    } finally {
      await collector.close();
    }
  }, 10_000);
});
