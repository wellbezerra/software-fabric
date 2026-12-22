import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'sf-models-'));
const original = readFileSync(`${root}models.yaml`, 'utf8');

function factory(cwd: string, ...args: string[]) {
  const r = spawnSync('node', [join(root, 'scripts/factory.ts'), ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function variant(name: string, change: (t: string) => string) {
  const file = join(tmp, name);
  writeFileSync(file, change(original));
  return factory(root, 'models', 'check', '--file', file);
}
function result(name: string, role: string, model: string, extra: object = {}) {
  const file = join(tmp, name);
  const base = {
    schema: 'result.v1',
    spec: 'SPEC-007',
    role,
    model,
    tool: 't',
    head_sha: 'a'.repeat(40),
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1,
  };
  const body =
    role === 'implementer'
      ? { status: 'READY', files: [], gates: [], deviations: [] }
      : { verdict: 'APPROVED', findings: [] };
  writeFileSync(file, JSON.stringify({ ...base, ...body, ...extra }));
  return file;
}

describe('models check and get', () => {
  it('accepts the repository file', () => {
    const c = factory(root, 'models', 'check');
    expect([c.code, c.out, c.err]).toEqual([0, '', '']);
  });

  const roles = ['planner', 'implementer', 'validator', 'reviewer', 'pr-reviewer'];
  const expected: Record<string, string[]> = {
    claude: [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-opus-5-5',
      'claude-opus-5-5',
    ],
    openai: ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-6-luna', 'gpt-6-luna'],
  };

  it.each(
    Object.keys(expected).flatMap((rail) => roles.map((role, i) => [rail, role, i] as const)),
  )('prints decision #43 for the %s rail and role %s', (rail, role, i) => {
    const g = factory(root, 'models', 'get', role, '--rail', rail);
    expect([g.code, g.out.trim()]).toEqual([0, expected[rail]?.[i]]);
  });

  it('defaults to the claude rail', () => {
    expect(factory(root, 'models', 'get', 'planner').out.trim()).toBe('claude-opus-5-5');
  });

  it('refuses malformed files naming the key', () => {
    const a = variant('a.yaml', (t) =>
      t.replace('tasks:', '  gemini:\n    planner: {model: x}\ntasks:'),
    );
    const b = variant('b.yaml', (t) =>
      t.replace(/ {4}validator:\n {6}model: claude-haiku-5-5\n/, ''),
    );
    const c = variant('c.yaml', (t) => t.replace('effort: high', 'effort: max'));
    expect([a.code, b.code, c.code]).toEqual([1, 1, 1]);
    expect(a.out).toContain('gemini');
    expect(b.out).toContain('validator');
    expect(c.out).toContain('effort');
  });

  it('refuses a validator or reviewer sharing an implementer model', () => {
    const a = variant('d.yaml', (t) =>
      t.replace(/(validator:\n {6}model: )claude-haiku-5-5/, '$1claude-sonnet-5-5'),
    );
    const b = variant('e.yaml', (t) =>
      t.replace(
        /(pr-reviewer:\n {6}model: gpt-6-luna\n {6}fallbacks: \[)gpt-5.4-nano/,
        '$1gpt-6.2-sol',
      ),
    );
    expect([a.code, b.code]).toEqual([1, 1]);
    expect(a.out).toContain('rail claude role validator');
    expect(b.out).toContain('rail openai role pr-reviewer');
  });

  it('exits 2 for unknown role, unknown rail, missing file and bad usage', () => {
    expect(factory(root, 'models', 'get', 'maintainer').code).toBe(2);
    expect(factory(root, 'models', 'get', 'validator', '--rail', 'gemini').code).toBe(2);
    expect(factory(root, 'models', 'get', 'planner', '--rail', 'toString').code).toBe(2);
    expect(factory(root, 'models', 'get', 'constructor').code).toBe(2);
    expect(factory(root, 'models', 'check', '--file', join(tmp, 'nope.yaml')).code).toBe(2);
    expect(factory(root, 'models').code).toBe(2);
    expect(factory(root, 'models', 'get').code).toBe(2);
  });
});

describe('independence', () => {
  it('exits 1 for the same model and 0 for another', () => {
    const impl = result('i.json', 'implementer', 'm1');
    const v = result('v.json', 'validator', 'm1');
    const r = result('r.json', 'reviewer', 'm2');
    expect(factory(root, 'independence', impl, v).code).toBe(1);
    expect(factory(root, 'independence', impl, r).code).toBe(0);
    expect(factory(root, 'independence', impl, r, v).code).toBe(1);
    expect(factory(root, 'independence', impl).code).toBe(2);
  });
});
