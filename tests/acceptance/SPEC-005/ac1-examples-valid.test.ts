import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXAMPLES_DIR, type JsonObject, REPO_ROOT, runValidate } from './support.ts';

function exampleFiles(): string[] {
  const names = readdirSync(EXAMPLES_DIR).filter((name) =>
    statSync(join(EXAMPLES_DIR, name)).isFile(),
  );
  if (names.length === 0) {
    throw new Error(`no examples in ${EXAMPLES_DIR}`);
  }
  return names.map((name) => `schemas/examples/${name}`);
}

function exampleDocuments(): JsonObject[] {
  return exampleFiles().flatMap((relative) => {
    const text = readFileSync(join(REPO_ROOT, relative), 'utf8');
    const lines = relative.endsWith('.jsonl')
      ? text.split('\n').filter((line) => line.trim() !== '')
      : [text];
    return lines.map((line) => JSON.parse(line) as JsonObject);
  });
}

describe('AC1: the documented examples are valid', () => {
  it('exits 0 and prints nothing for every file in schemas/examples/', () => {
    const result = runValidate(exampleFiles());
    expect(result.status).toBe(0);
    expect(result.output.trim()).toBe('');
  });

  it('has one example per schema and per result.v1 role', () => {
    const documents = exampleDocuments();
    const schemas = new Set(documents.map((document) => document.schema));
    const roles = new Set(
      documents
        .filter((document) => document.schema === 'result.v1')
        .map((document) => document.role),
    );
    expect([...schemas]).toEqual(
      expect.arrayContaining(['packet.v1', 'result.v1', 'ledger-event.v1']),
    );
    expect([...roles]).toEqual(
      expect.arrayContaining(['implementer', 'validator', 'reviewer', 'pr-reviewer']),
    );
  });
});
