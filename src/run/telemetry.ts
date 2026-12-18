import { homedir } from 'node:os';
import { join } from 'node:path';

/** Variable naming the LangWatch OTLP endpoint. Unset or blank means telemetry off. */
export const ENDPOINT_VAR = 'LANGWATCH_OTEL_ENDPOINT';
/** Variable overriding the ingest key file (default `~/.config/langwatch/ingest-key`). */
export const KEY_FILE_VAR = 'LANGWATCH_INGEST_KEY_FILE';

/** The ingest key file: `LANGWATCH_INGEST_KEY_FILE` when set, else `~/.config/langwatch/ingest-key`. */
export function keyFilePath(env: NodeJS.ProcessEnv): string {
  const set = env[KEY_FILE_VAR];
  return set !== undefined && set.trim() !== ''
    ? set
    : join(homedir(), '.config/langwatch/ingest-key');
}

/** Result of reading the endpoint variable. */
export interface EndpointResult {
  /** The trimmed endpoint, or null when telemetry is off or the value is unusable. */
  endpoint: string | null;
  /** Issues that stop the run. They name the variable, never its value. */
  issues: string[];
}

/** Unset or blank is telemetry off; otherwise an http(s) URL without user information. */
export function endpointFromEnvironment(value: string | undefined): EndpointResult {
  if (value === undefined || value.trim() === '') return { endpoint: null, issues: [] };
  const endpoint = value.trim();
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { endpoint: null, issues: [`${ENDPOINT_VAR} is not a URL`] };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return { endpoint: null, issues: [`${ENDPOINT_VAR} must use http or https`] };
  if (url.username !== '' || url.password !== '')
    return { endpoint: null, issues: [`${ENDPOINT_VAR} must not contain user information`] };
  return { endpoint, issues: [] };
}

/** Percent-encodes every UTF-8 byte outside A-Z a-z 0-9 . _ - */
export function encodeAttribute(value: string): string {
  let out = '';
  for (const char of value) {
    if (/^[A-Za-z0-9._-]$/.test(char)) out += char;
    else
      for (const byte of new TextEncoder().encode(char))
        out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** The `Authorization` header for key file text, or null when it is empty or not one line. */
export function bearerHeaders(keyFileText: string): Record<string, string> | null {
  const key = keyFileText.trim();
  if (key === '' || /[\r\n]/.test(key)) return null;
  return { Authorization: `Bearer ${key}` };
}

const TELEMETRY_PREFIXES = ['OTEL_', 'CLAUDE_CODE_ENABLE_TELEMETRY', 'CLAUDE_CODE_ENHANCED'];
const WITHHELD = ['LANGWATCH_INGEST_KEY', 'GITHUB_APP_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];

/**
 * Builds the child environment from `base`: drops inherited telemetry variables and credentials,
 * then adds telemetry enablement, the endpoint and the factory resource attributes (including `factory.skill_version` when given) when
 * `endpoint` is set. The ingest key is never added; the headers helper reads it from its file.
 */
export function childEnvironment(
  base: NodeJS.ProcessEnv,
  endpoint: string | null,
  labels: { spec: string; role: string; tool: string; model: string; skillVersion?: string },
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || WITHHELD.includes(name) || name === ENDPOINT_VAR) continue;
    if (TELEMETRY_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    env[name] = value;
  }
  if (endpoint === null) return env;
  env.CLAUDE_CODE_ENABLE_TELEMETRY = '1';
  env.OTEL_EXPORTER_OTLP_ENDPOINT = endpoint;
  env[ENDPOINT_VAR] = endpoint;
  env.OTEL_RESOURCE_ATTRIBUTES = [
    ['factory.spec', labels.spec],
    ['factory.role', labels.role],
    ['factory.tool', labels.tool],
    ['factory.model', labels.model],
    ...(labels.skillVersion === undefined ? [] : [['factory.skill_version', labels.skillVersion]]),
  ]
    .map(([name, value]) => `${name}=${encodeAttribute(value as string)}`)
    .join(',');
  return env;
}
