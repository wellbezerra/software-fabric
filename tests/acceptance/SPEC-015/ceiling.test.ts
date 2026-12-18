import { afterEach, describe, expect, it } from 'vitest';
import {
  assign,
  attempt,
  blockedFixture,
  budget,
  cleanup,
  cli,
  fakeLauncher,
  fixture,
  raiseBy,
  recordName,
  runBody,
  SPEC,
  setFrontMatter,
  writeRecord,
} from './support.ts';

describe('SPEC-015 budget: ceilings, spend and usage', () => {
  afterEach(cleanup);

  it('AC1: a numeric budget is the base ceiling for any kind and risk', async () => {
    const fx = await fixture();
    await setFrontMatter(fx, { kind: 'product', risk: 'high', budget: '2.5' });
    const out = await budget(fx);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({
      spec: SPEC,
      kind: 'product',
      risk: 'high',
      base_usd: 2.5,
      raises: [],
      raised_usd: 0,
      ceiling_usd: 2.5,
      spend_usd: 0,
      unmeasured_runs: 0,
      unmeasured: [],
      remaining_usd: 2.5,
    });
  }, 10_000);

  it('AC1: budget default uses the built-in defaults for every kind and risk', async () => {
    const fx = await fixture();
    const expected: Record<string, Record<string, number>> = {
      factory: { low: 5, medium: 10, high: 20 },
      product: { low: 3, medium: 6, high: 12 },
    };
    for (const kind of Object.keys(expected)) {
      for (const risk of Object.keys(expected[kind] ?? {})) {
        await setFrontMatter(fx, { kind, risk, budget: 'default' });
        const out = await budget(fx);
        expect(out.code).toBe(0);
        const report = JSON.parse(out.stdout) as Record<string, unknown>;
        expect(report.kind).toBe(kind);
        expect(report.risk).toBe(risk);
        expect(report.base_usd).toBe(expected[kind]?.[risk]);
        expect(report.ceiling_usd).toBe(expected[kind]?.[risk]);
      }
    }
  }, 10_000);

  it('AC1: budget default reads factory.yaml budgets and falls back for absent keys', async () => {
    const fx = await fixture(
      'armed: true\nbudgets:\n  factory:\n    medium: 7\n  product:\n    low: 0.5\n',
    );
    const cases: Array<[string, string, number]> = [
      ['factory', 'medium', 7],
      ['factory', 'low', 5],
      ['product', 'low', 0.5],
      ['product', 'high', 12],
    ];
    for (const [kind, risk, base] of cases) {
      await setFrontMatter(fx, { kind, risk, budget: 'default' });
      const report = JSON.parse((await budget(fx)).stdout) as Record<string, unknown>;
      expect(report.base_usd).toBe(base);
      expect(report.ceiling_usd).toBe(base);
    }
  }, 10_000);

  it('AC1: recorded raises add to the base ceiling and appear in the report', async () => {
    const { fx } = await blockedFixture(1, 2);
    expect((await raiseBy(fx, 2)).code).toBe(0);
    const packet = await assign(fx);
    const { launcher } = fakeLauncher(fx, packet, 2);
    await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect((await raiseBy(fx, 1)).code).toBe(0);
    const report = JSON.parse((await budget(fx)).stdout) as Record<string, unknown>;
    expect(report).toMatchObject({
      base_usd: 1,
      raises: [2, 1],
      raised_usd: 3,
      ceiling_usd: 4,
      spend_usd: 4,
      remaining_usd: 0,
    });
  }, 10_000);

  it('AC2: spend sums numeric costs, counts unmeasured records and ignores other files', async () => {
    const fx = await fixture();
    await writeRecord(fx, recordName('implementer', 'abcd'), runBody('implementer', 0.5));
    await writeRecord(fx, recordName('reviewer', 'bcde'), runBody('reviewer', 0.25));
    await writeRecord(fx, recordName('validator', 'cdef'), runBody('validator', null));
    const missing = runBody('pr-reviewer', 1);
    delete missing.cost_usd;
    const missingName = recordName('pr-reviewer', 'defg');
    await writeRecord(fx, missingName, missing);
    const unmeasuredName = recordName('validator', 'cdef');
    await writeRecord(fx, 'notes.txt', { cost_usd: 99 });
    await writeRecord(fx, 'scratch.json', { schema: 'other.v1', cost_usd: 99 });
    const out = await budget(fx);
    expect(out.code).toBe(0);
    const report = JSON.parse(out.stdout) as Record<string, unknown>;
    expect(report.spend_usd).toBe(0.75);
    expect(report.unmeasured_runs).toBe(2);
    expect([...(report.unmeasured as string[])].sort()).toEqual(
      [unmeasuredName, missingName].sort(),
    );
    expect(report.remaining_usd).toBe(4.25);
  }, 10_000);

  it('AC8: malformed ids, a missing or non-positive --usd and unknown arguments exit 2', async () => {
    const fx = await fixture();
    const usage: string[][] = [
      ['budget', 'SPEC-15'],
      ['budget'],
      ['budget', SPEC, '--bogus'],
      ['raise-challenge', SPEC],
      ['raise-challenge', SPEC, '--usd', '0'],
      ['raise-challenge', SPEC, '--usd', '-1'],
      ['raise-challenge', 'nope', '--usd', '1'],
      ['raise', 'nope'],
    ];
    for (const args of usage) {
      const out = await cli(fx, args, { input: '' });
      expect(out.code, args.join(' ')).toBe(2);
      expect(out.stderr.length, args.join(' ')).toBeGreaterThan(0);
    }
  }, 10_000);
});
