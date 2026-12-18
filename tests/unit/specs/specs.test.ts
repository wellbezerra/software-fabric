import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { checkSpec, parseFrontMatter } from '../../../src/specs/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const validate = loadSchemas(`${root}schemas/`).get('spec.v1') as NonNullable<
  ReturnType<ReturnType<typeof loadSchemas>['get']>
>;
const good = readFileSync(`${root}docs/specs/SPEC-006-spec-v1-check.md`, 'utf8');
const name = 'docs/specs/SPEC-006-x.md';
const run = (text: string, file = name) => checkSpec(file, text, validate).join('\n');

describe('parseFrontMatter', () => {
  it('parses scalars, inline and block lists', () => {
    const r = parseFrontMatter([
      '---',
      'a: x y',
      'b: 3',
      'c: "q"',
      'd: []',
      'e: [1, z]',
      'f:',
      '  - p',
      '  - q',
      '---',
    ]);
    expect(r).toMatchObject({
      ok: true,
      value: { data: { a: 'x y', b: 3, c: 'q', d: [], e: [1, 'z'], f: ['p', 'q'] }, end: 10 },
    });
  });
  it('parses plain decimals and keeps other dotted text as strings', () => {
    const r = parseFrontMatter([
      '---',
      'a: 2.5',
      'b: -0.25',
      'c: 1.2.3',
      'd: .5',
      'e: 5.',
      'f: 1e3',
      '---',
    ]);
    expect(r).toMatchObject({
      ok: true,
      value: { data: { a: 2.5, b: -0.25, c: '1.2.3', d: '.5', e: '5.', f: '1e3' } },
    });
  });
  it('names the line of a nested map', () => {
    const r = parseFrontMatter(['---', 'budget:', '  usd: 5', '---']);
    expect(r).toMatchObject({ ok: false, problems: [{ line: 3 }] });
  });
  it('refuses a missing close', () => {
    expect(parseFrontMatter(['---', 'a: 1']).ok).toBe(false);
  });
});

describe('checkSpec', () => {
  it('accepts a valid spec', () => {
    expect(run(good)).toBe('');
  });
  it('flags schema keys with their line', () => {
    expect(run(good.replace('risk: medium', 'risk: extreme'))).toMatch(/:\d+ front matter risk/);
    expect(run(good.replace('issue: 8\n', ''))).toContain('issue');
    expect(run(good.replace('budget:', 'owner: me\nbudget:'))).toContain('owner');
  });
  it('flags id and title mismatches', () => {
    expect(run(good, 'docs/specs/SPEC-007-x.md')).toContain('id SPEC-006');
    expect(run(good.replace('# SPEC-006: spec.v1', '# SPEC-006: other'))).toContain('title');
  });
  it('flags sections', () => {
    expect(run(good.replace('## Non-goals', '## Other'))).toContain('Non-goals');
    expect(run(good.replace(/## Docs impact\n[\s\S]*$/, '## Docs impact\n'))).toContain(
      'Docs impact is empty',
    );
    expect(run(good.replace('## Context', 'Second paragraph.\n\n## Context'))).toContain(
      'one paragraph',
    );
  });
  it('flags criteria', () => {
    expect(run(good.replace('### AC2', '### AC3'))).toContain('AC3 must be AC2');
    expect(run(good.replace('- Then it exits 0 and prints nothing\n', ''))).toContain(
      'AC1: missing - Then',
    );
    expect(run(good.replace('layer: integration', 'layer: manual'))).toContain('layer must be');
    expect(run(good.replace('deferred_proofs: []', 'deferred_proofs: ["AC9 — a — b"]'))).toContain(
      'AC9',
    );
  });
  it('flags size and placeholders', () => {
    expect(run(`${good}${'x'.repeat(8200)}`)).toContain('size');
    expect(run(`${good}\n{{todo}}\n`)).toContain('placeholder');
  });
});
