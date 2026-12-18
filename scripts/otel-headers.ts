// Headers helper for Claude Code's `otelHeadersHelper`. Prints a JSON object of OTLP headers.
// It hands out the bearer header only when OTEL_EXPORTER_OTLP_ENDPOINT equals the configured
// LANGWATCH_OTEL_ENDPOINT; otherwise it prints {}. The key file is LANGWATCH_INGEST_KEY_FILE
// (default ~/.config/langwatch/ingest-key).

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  bearerHeaders,
  ENDPOINT_VAR,
  endpointFromEnvironment,
  KEY_FILE_VAR,
} from '../src/run/telemetry.ts';

function main(): number {
  const configured = endpointFromEnvironment(process.env[ENDPOINT_VAR]).endpoint;
  if (configured === null || process.env.OTEL_EXPORTER_OTLP_ENDPOINT !== configured) {
    process.stdout.write('{}\n');
    return 0;
  }
  const set = process.env[KEY_FILE_VAR];
  const file =
    set !== undefined && set.trim() !== '' ? set : join(homedir(), '.config/langwatch/ingest-key');
  let headers: Record<string, string> | null = null;
  try {
    headers = bearerHeaders(readFileSync(file, 'utf8'));
  } catch {
    headers = null;
  }
  if (headers === null) {
    process.stderr.write(`ingest key file ${file} is missing, empty or not one line\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(headers)}\n`);
  return 0;
}

process.exitCode = main();
