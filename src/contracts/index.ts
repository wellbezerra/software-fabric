// Pure contracts logic: load the versioned JSON Schemas from disk and validate documents.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export type SchemaSet = Map<string, ValidateFunction>;

/** Reads every `*.v1.json` in a directory (at run time) and compiles it, keyed by `<name>.v1`. */
export function loadSchemas(dir: string): SchemaSet {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictTypes: false,
    strictRequired: false,
  });
  addFormats.default(ajv);
  const set: SchemaSet = new Map();
  for (const file of readdirSync(dir).filter((f) => /\.v\d+\.json$/.test(f))) {
    const schema = JSON.parse(readFileSync(join(dir, file), 'utf8')) as object;
    set.set(file.replace(/\.json$/, ''), ajv.compile(schema));
  }
  return set;
}

export interface Problem {
  pointer: string;
  message: string;
}

function describe(e: ErrorObject): string {
  const p = e.params as Record<string, unknown>;
  const field = p.missingProperty ?? p.additionalProperty ?? p.unevaluatedProperty;
  return typeof field === 'string' ? `${e.message}: ${field}` : (e.message ?? 'is invalid');
}

/** Validates one parsed document; the schema is chosen from its `schema` field. */
export function validateDocument(schemas: SchemaSet, doc: unknown): Problem[] {
  const name =
    typeof doc === 'object' && doc !== null ? (doc as { schema?: unknown }).schema : null;
  if (typeof name !== 'string') {
    return [{ pointer: '/schema', message: 'must be a string naming a schema, like "result.v1"' }];
  }
  const validate = schemas.get(name);
  if (!validate) return [{ pointer: '/schema', message: `unknown schema "${name}"` }];
  if (validate(doc)) return [];
  return (validate.errors ?? [])
    .filter((e) => e.keyword !== 'if')
    .map((e) => ({ pointer: e.instancePath, message: describe(e) }));
}

export function formatProblem(file: string, line: number | null, p: Problem): string {
  return `${file}${line === null ? '' : `:${line}`} ${p.pointer === '' ? '/' : p.pointer} ${p.message}`;
}

/** Validates a file's text: `.jsonl` line by line, anything else as one document. */
export function validateText(schemas: SchemaSet, file: string, text: string): string[] {
  const out: string[] = [];
  const check = (raw: string, line: number | null) => {
    let doc: unknown;
    try {
      doc = JSON.parse(raw);
    } catch (e) {
      out.push(
        formatProblem(file, line, {
          pointer: '/',
          message: `malformed JSON: ${(e as Error).message}`,
        }),
      );
      return;
    }
    for (const p of validateDocument(schemas, doc)) out.push(formatProblem(file, line, p));
  };
  if (file.endsWith('.jsonl')) {
    text.split('\n').forEach((raw, i) => {
      if (raw.trim() !== '') check(raw, i + 1);
    });
  } else {
    check(text, null);
  }
  return out;
}
