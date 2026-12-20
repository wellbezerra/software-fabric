import { expect, it } from 'vitest';
import {
  bearerHeaders,
  childEnvironment,
  encodeAttribute,
  endpointFromEnvironment,
} from '../../../src/run/telemetry.ts';

const labels = { spec: 'SPEC-014', role: 'implementer', tool: 'claude', model: 'm 1' };

it('treats unset and blank endpoints as off and rejects unusable ones', () => {
  expect(endpointFromEnvironment(undefined)).toEqual({ endpoint: null, issues: [] });
  expect(endpointFromEnvironment('  ')).toEqual({ endpoint: null, issues: [] });
  expect(endpointFromEnvironment(' https://lw.example.test/otel ').endpoint).toBe(
    'https://lw.example.test/otel',
  );
  for (const bad of ['nope', 'ftp://x.test', 'https://user:pw@x.test'])
    expect(endpointFromEnvironment(bad).issues).toHaveLength(1);
});

it('adds the telemetry variables only when on and drops inherited ones', () => {
  const base = { PATH: '/bin', OTEL_FOO: 'x', CLAUDE_CODE_ENABLE_TELEMETRY: '1', GH_TOKEN: 'a' };
  const off = childEnvironment(base, null, labels);
  expect(off).toEqual({ PATH: '/bin' });
  const on = childEnvironment(
    { ...base, LANGWATCH_INGEST_KEY: 'k' },
    'https://lw.example.test',
    labels,
  );
  expect(on.CLAUDE_CODE_ENABLE_TELEMETRY).toBe('1');
  expect(on.OTEL_EXPORTER_OTLP_ENDPOINT).toBe('https://lw.example.test');
  expect(on.OTEL_RESOURCE_ATTRIBUTES).toBe(
    'factory.spec=SPEC-014,factory.role=implementer,factory.tool=claude,factory.model=m%201',
  );
  expect(on.GH_TOKEN).toBeUndefined();
  expect(on.LANGWATCH_INGEST_KEY).toBeUndefined();
});

it('adds the skill version resource attribute when given', () => {
  const on = childEnvironment({ PATH: '/bin' }, 'https://lw.example.test', {
    ...labels,
    skillVersion: '1.2.3',
  });
  expect(on.OTEL_RESOURCE_ATTRIBUTES).toMatch(/,factory\.skill_version=1\.2\.3$/);
});

it('encodes attributes and builds bearer headers', () => {
  expect(encodeAttribute('a b/é')).toBe('a%20b%2F%C3%A9');
  expect(bearerHeaders('launcher-supplied-value-123\n')).toEqual({
    Authorization: 'Bearer launcher-supplied-value-123',
  });
  expect(bearerHeaders('')).toBeNull();
  expect(bearerHeaders('a\nb')).toBeNull();
});
