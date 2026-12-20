import { randomBytes } from 'node:crypto';
import type { TraceExporter, TraceRequest, TraceSpan } from './types.ts';

/** The default exporter: one OTLP/HTTP POST with a 10 second limit; non-2xx statuses throw. */
export const defaultExporter: TraceExporter = async (request: TraceRequest) => {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`collector answered ${response.status}`);
};

function attribute(key: string, value: string | number | null) {
  if (value === null) return [];
  if (typeof value === 'string') return [{ key, value: { stringValue: value } }];
  return [
    Number.isInteger(value)
      ? { key, value: { intValue: String(value) } }
      : { key, value: { doubleValue: value } },
  ];
}

const nanos = (iso: string) => String(BigInt(Date.parse(iso)) * 1_000_000n);

/**
 * Builds the OTLP/HTTP JSON request for one span: `<endpoint>/v1/traces` with the bearer header.
 * Attributes: `factory.spec|role|tool|model|skill_version`, `factory.input_tokens`,
 * `factory.cached_input_tokens`, `factory.output_tokens`, `factory.cost_usd`,
 * `factory.exit_status` and `factory.outcome`. Null values are omitted.
 */
export function buildTraceRequest(
  endpoint: string,
  headers: Record<string, string>,
  span: TraceSpan,
): TraceRequest {
  const attributes = [
    ...attribute('factory.spec', span.spec),
    ...attribute('factory.role', span.role),
    ...attribute('factory.tool', span.tool),
    ...attribute('factory.model', span.model),
    ...attribute('factory.skill_version', span.skillVersion),
    ...attribute('factory.input_tokens', span.inputTokens),
    ...attribute('factory.cached_input_tokens', span.cachedInputTokens),
    ...attribute('factory.output_tokens', span.outputTokens),
    ...attribute('factory.cost_usd', span.costUsd),
    ...attribute('factory.exit_status', span.exitStatus),
    ...attribute('factory.outcome', span.outcome),
  ];
  const body = {
    resourceSpans: [
      {
        resource: { attributes: attribute('service.name', 'software-factory') },
        scopeSpans: [
          {
            scope: { name: 'factory' },
            spans: [
              {
                traceId: randomBytes(16).toString('hex'),
                spanId: randomBytes(8).toString('hex'),
                name: 'factory.run',
                kind: 1,
                startTimeUnixNano: nanos(span.startedAt),
                endTimeUnixNano: nanos(span.endedAt),
                attributes,
                status: { code: span.outcome === 'ok' ? 1 : 2 },
              },
            ],
          },
        ],
      },
    ],
  };
  return {
    url: `${endpoint.replace(/\/+$/, '')}/v1/traces`,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}
