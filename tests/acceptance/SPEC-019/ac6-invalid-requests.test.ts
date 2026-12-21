import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approvedFixture, cleanup, type Fixture, SPEC } from '../SPEC-018/support.ts';
import { raw, tree } from './support.ts';

let fx: Fixture;

describe('SPEC-019 AC6: invalid requests', () => {
  beforeAll(async () => {
    fx = await approvedFixture();
  }, 10_000);

  afterAll(cleanup);

  const cases: [string, string[], 1 | 2][] = [
    ['missing ID', [], 2],
    ['lowercase ID', ['spec-018'], 2],
    ['short ID', ['SPEC-18'], 2],
    ['path-like ID', ['../SPEC-018'], 2],
    ['empty selector', [SPEC, '--fields', ''], 2],
    ['selector without value', [SPEC, '--fields'], 2],
    ['empty field in selector', [SPEC, '--fields', 'state,'], 2],
    ['duplicate field', [SPEC, '--fields', 'state,tip,state'], 2],
    ['unknown field', [SPEC, '--fields', 'state,notes'], 2],
    ['extra argument', [SPEC, 'extra'], 2],
    ['extra argument after selector', [SPEC, '--fields', 'state', 'extra'], 2],
    ['unknown option', [SPEC, '--verbose'], 2],
    ['absent ledger', ['SPEC-777'], 1],
    ['absent ledger with selector', ['SPEC-777', '--fields', 'state'], 1],
  ];

  it.each(cases)(
    'AC6: %s exits with its class, empty stdout and a diagnostic',
    async (_name, args, code) => {
      const before = await tree(fx.dir);
      const out = await raw(fx.dir, fx.env, ['context', ...args]);
      expect(out.code, out.stderr).toBe(code);
      expect(out.stdout).toBe('');
      expect(out.stderr.trim().length).toBeGreaterThan(0);
      expect(await tree(fx.dir)).toEqual(before);
    },
  );
});
