import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  formatProblem,
  loadSchemas,
  validateDocument,
  validateText,
} from '../../../src/contracts/index.ts';

const dir = fileURLToPath(new URL('../../../schemas/', import.meta.url));
const schemas = loadSchemas(dir);
const example = (name: string) =>
  JSON.parse(readFileSync(`${dir}examples/${name}`, 'utf8')) as Record<string, unknown>;

describe('loadSchemas', () => {
  it('loads the v1 schemas', () => {
    expect([...schemas.keys()].sort()).toEqual([
      'checkpoint.v1',
      'ledger-event.v1',
      'models.v1',
      'packet.v1',
      'result.v1',
      'spec.v1',
    ]);
  });
});

describe('validateDocument', () => {
  it.each([
    'packet',
    'result-implementer',
    'result-validator',
    'result-reviewer',
    'result-pr-reviewer',
  ])('accepts the %s example', (name) => {
    expect(validateDocument(schemas, example(`${name}.json`))).toEqual([]);
  });

  it('names unknown, missing and out-of-enum fields', () => {
    const base = example('result-implementer.json');
    const extra = validateDocument(schemas, { ...base, extra: 1 });
    expect(extra.map((p) => p.message).join()).toContain('extra');
    const { model: _model, ...noModel } = base;
    expect(
      validateDocument(schemas, noModel)
        .map((p) => p.message)
        .join(),
    ).toContain('model');
    expect(validateDocument(schemas, { ...base, status: 'DONE' })[0]?.pointer).toBe('/status');
  });

  it('rejects an approval that hides a failure', () => {
    const base = example('result-validator.json');
    expect(validateDocument(schemas, { ...base, verdict: 'VALIDATED' })).not.toEqual([]);
    const passing = (base.criteria as object[]).slice(0, 1);
    expect(validateDocument(schemas, { ...base, criteria: passing })).not.toEqual([]);
  });

  it('rejects a validator result without criteria', () => {
    const base = example('result-validator.json');
    expect(validateDocument(schemas, { ...base, criteria: [] })).not.toEqual([]);
  });

  it('rejects pr on a reviewer and a missing pr on a pr-reviewer', () => {
    expect(validateDocument(schemas, { ...example('result-reviewer.json'), pr: 1 })).not.toEqual(
      [],
    );
    const { pr: _pr, ...noPr } = example('result-pr-reviewer.json');
    expect(validateDocument(schemas, noPr)).not.toEqual([]);
  });

  it('rejects READY over a failing gate and BLOCKED without notes', () => {
    const base = example('result-implementer.json');
    const gates = [{ name: 'lint', status: 'fail' }];
    expect(validateDocument(schemas, { ...base, gates })).not.toEqual([]);
    expect(validateDocument(schemas, { ...base, status: 'BLOCKED' })).not.toEqual([]);
  });

  it('reports a missing or unknown schema field', () => {
    expect(validateDocument(schemas, {})[0]?.pointer).toBe('/schema');
    expect(validateDocument(schemas, { schema: 'unknown.v1' })[0]?.message).toContain('unknown.v1');
  });
});

describe('validateText', () => {
  it('checks jsonl lines one by one', () => {
    const lines = readFileSync(`${dir}examples/ledger.jsonl`, 'utf8').trim().split('\n');
    const bad2 = lines[1]?.replace('"approved"', '"shipped"') ?? '';
    const bad3 = lines[2]?.replace(/"prev":"[0-9a-f]+"/, '"prev":"abcdefghij"') ?? '';
    const out = validateText(schemas, 'l.jsonl', [lines[0], bad2, bad3].join('\n'));
    expect(out.every((l) => l.startsWith('l.jsonl:2 ') || l.startsWith('l.jsonl:3 '))).toBe(true);
    expect(out.some((l) => l.startsWith('l.jsonl:2 '))).toBe(true);
    expect(out.some((l) => l.startsWith('l.jsonl:3 '))).toBe(true);
  });

  it('reports malformed JSON', () => {
    expect(validateText(schemas, 'x.json', '{')[0]).toContain('malformed JSON');
  });
});

describe('formatProblem', () => {
  it('formats with and without a line', () => {
    expect(formatProblem('f', null, { pointer: '/a', message: 'm' })).toBe('f /a m');
    expect(formatProblem('f', 3, { pointer: '', message: 'm' })).toBe('f:3 / m');
  });
});
