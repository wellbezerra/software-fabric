import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import {
  checkConfigIndependence,
  checkModelsText,
  checkResultIndependence,
  getModel,
  type ModelsFile,
} from '../../../src/models/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemas = loadSchemas(`${root}schemas/`);
const text = readFileSync(`${root}models.yaml`, 'utf8');

describe('checkModelsText', () => {
  it('accepts the repository file', () => {
    const r = checkModelsText(schemas, 'models.yaml', text);
    expect(r.problems).toEqual([]);
    expect(r.doc?.default_rail).toBe('claude');
  });
  it('reports malformed YAML', () => {
    expect(checkModelsText(schemas, 'm.yaml', 'a: [').problems[0]).toContain('malformed YAML');
  });
  it('names a bad effort and an unknown rail', () => {
    const bad = checkModelsText(schemas, 'm.yaml', text.replace('effort: high', 'effort: max'));
    expect(bad.problems.join('\n')).toContain('/rails/claude/planner/effort');
    const rail = checkModelsText(
      schemas,
      'm.yaml',
      `${text.replace('tasks:', '  gemini: {}\ntasks:')}`,
    );
    expect(rail.problems.join('\n')).toContain('gemini');
  });
  it('requires default_rail to be a rail', () => {
    const r = checkModelsText(
      schemas,
      'm.yaml',
      text.replace('default_rail: claude', 'default_rail: openai'),
    );
    expect(r.problems).toEqual([]);
  });
});

describe('checkConfigIndependence', () => {
  const doc = checkModelsText(schemas, 'm', text).doc as ModelsFile;
  it('passes decision #43', () => {
    expect(checkConfigIndependence(doc)).toEqual([]);
  });
  it('names the rail and role of a shared primary or fallback', () => {
    const a = structuredClone(doc);
    a.rails.claude = { ...a.rails.claude, validator: { model: 'claude-sonnet-5-5' } } as never;
    expect(checkConfigIndependence(a)[0]).toContain('rail claude role validator');
    const b = structuredClone(doc);
    b.rails.openai = {
      ...b.rails.openai,
      'pr-reviewer': { model: 'gpt-6-luna', fallbacks: ['gpt-6.2-sol'] },
    } as never;
    expect(checkConfigIndependence(b)[0]).toContain('rail openai role pr-reviewer');
  });
});

describe('getModel', () => {
  const doc = checkModelsText(schemas, 'm', text).doc as ModelsFile;
  it('uses the default rail and an explicit one', () => {
    expect(getModel(doc, 'planner')).toBe('claude-opus-5-5');
    expect(getModel(doc, 'planner', 'openai')).toBe('gpt-6.2-astra');
  });
  it('returns null for an unknown role or rail', () => {
    expect(getModel(doc, 'maintainer')).toBeNull();
    expect(getModel(doc, 'validator', 'gemini')).toBeNull();
    expect(getModel(doc, 'planner', 'toString')).toBeNull();
    expect(getModel(doc, 'constructor')).toBeNull();
  });
});

describe('checkResultIndependence', () => {
  const impl = { spec: 'SPEC-007', role: 'implementer', model: 'm1' };
  it('refuses the same model and accepts another', () => {
    expect(
      checkResultIndependence(impl, { spec: 'SPEC-007', role: 'validator', model: 'm1' }),
    ).toHaveLength(1);
    expect(
      checkResultIndependence(impl, { spec: 'SPEC-007', role: 'reviewer', model: 'm2' }),
    ).toEqual([]);
  });
  it('refuses another spec and a wrong role', () => {
    expect(
      checkResultIndependence(impl, { spec: 'SPEC-008', role: 'reviewer', model: 'm2' }),
    ).toHaveLength(1);
    expect(
      checkResultIndependence(impl, { spec: 'SPEC-007', role: 'planner', model: 'm2' }),
    ).toHaveLength(1);
    expect(
      checkResultIndependence(
        { ...impl, role: 'validator' },
        { ...impl, role: 'reviewer', model: 'm2' },
      ),
    ).toHaveLength(1);
  });
});
