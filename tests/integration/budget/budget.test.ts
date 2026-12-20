import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { verify } from '../../../src/ledger/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import { workflow } from '../../../src/workflow/index.ts';
import { type Fixture, historyTo, makeFixture, record, recorder, root, spec } from './fixture.ts';

const schemas = loadSchemas(join(root, 'schemas'));
const env = { PATH: process.env.PATH };
let fx: Fixture;
afterEach(() => fx.cleanup());

function report(extra: string[] = []) {
  const out = fx.cli(['budget', spec, ...extra]);
  expect(out.status, String(out.stderr)).toBe(0);
  return JSON.parse(String(out.stdout));
}

const defaults = {
  factory: { low: 5, medium: 10, high: 20 },
  product: { low: 3, medium: 6, high: 12 },
};

for (const kind of ['factory', 'product'] as const) {
  for (const risk of ['low', 'medium', 'high'] as const) {
    it(`AC1 resolves the ceiling for ${kind} ${risk}`, () => {
      fx = makeFixture({ kind, risk });
      expect(report()).toMatchObject({ kind, risk, base_usd: defaults[kind][risk] });
      fx.cleanup();
      fx = makeFixture({ kind, risk }, `armed: true\nbudgets:\n  ${kind}:\n    ${risk}: 7.5\n`);
      expect(report()).toMatchObject({ base_usd: 7.5, ceiling_usd: 7.5 });
      fx.cleanup();
      fx = makeFixture(
        { kind, risk, budget: '2' },
        `armed: true\nbudgets:\n  ${kind}:\n    ${risk}: 7.5\n`,
      );
      expect(report()).toMatchObject({ base_usd: 2, raises: [], ceiling_usd: 2 });
    });
  }
}

it('AC1 adds recorded raises, works disarmed and refuses an invalid configuration', () => {
  fx = makeFixture({ budget: '1' }, 'armed: false\n');
  fx.chain([
    ...historyTo('implementing'),
    { to: 'blocked', failure: 'budget', spend_usd: 1, ceiling_usd: 1 },
    { to: 'implementing', raise_usd: 0.5, spend_usd: 1, ceiling_usd: 1 },
    { to: 'blocked', failure: 'budget', spend_usd: 1.5, ceiling_usd: 1.5 },
    { to: 'implementing', raise_usd: 2, spend_usd: 1.5, ceiling_usd: 1.5 },
  ]);
  expect(report()).toMatchObject({
    base_usd: 1,
    raises: [0.5, 2],
    raised_usd: 2.5,
    ceiling_usd: 3.5,
    spend_usd: 0,
    remaining_usd: 3.5,
  });
  fx.cleanup();
  fx = makeFixture({}, 'armed: true\nbudgets:\n  factory:\n    high: -1\n');
  const bad = fx.cli(['budget', spec]);
  expect(bad.status).toBe(1);
  expect(String(bad.stderr)).toContain('budgets.factory.high');
});

it('AC2 sums numeric costs, counts unmeasured records and ignores other files', () => {
  fx = makeFixture({ budget: '5' });
  fx.runs({
    'a-implementer.json': record(0.1),
    'b-validator.json': record(0.2),
    'c-pr-reviewer.json': record(null),
    'd-implementer.json': record('1.5'),
    'a-implementer.settings.json': JSON.stringify({ permissions: {} }),
    'notes.txt': 'cost_usd 99',
    'other.json': JSON.stringify({ schema: 'something-else', cost_usd: 99 }),
    'broken.json': '{',
  });
  const out = report();
  expect(out).toMatchObject({
    measured_usd: 0.3,
    estimated_usd: 4,
    spend_usd: 4.3,
    estimated_runs: 4,
    unmeasured_runs: 4,
    unmeasured_run_usd: 1,
    remaining_usd: 0.7,
  });
  expect(out.unmeasured).toEqual([
    'broken.json',
    'c-pr-reviewer.json',
    'd-implementer.json',
    'other.json',
  ]);
});

it('charges the configured amount per estimated run and warns on stderr', () => {
  fx = makeFixture({ budget: '5' }, 'armed: true\nbudget:\n  unmeasured_run_usd: 0.25\n');
  fx.runs({ 'a-implementer.json': record(0.1), 'b-validator.json': record(null), 'x.json': '{' });
  const out = fx.cli(['budget', spec]);
  expect(out.status).toBe(0);
  expect(JSON.parse(String(out.stdout))).toMatchObject({
    measured_usd: 0.1,
    estimated_usd: 0.5,
    spend_usd: 0.6,
    estimated_runs: 2,
    unmeasured_run_usd: 0.25,
  });
  expect(String(out.stderr)).toMatch(/2 run\(s\).*\$0\.25.*\$0\.5 estimated/);
});

it('prints no warning without estimated runs and refuses a bad charge', () => {
  fx = makeFixture({ budget: '5' });
  fx.runs({ 'a-implementer.json': record(0.1) });
  expect(String(fx.cli(['budget', spec]).stderr)).toBe('');
  fx.cleanup();
  for (const bad of ['-1', '"x"', '[1]']) {
    fx = makeFixture({}, `armed: true\nbudget:\n  unmeasured_run_usd: ${bad}\n`);
    const refused = fx.cli(['budget', spec]);
    expect(refused.status).toBe(1);
    expect(String(refused.stderr)).toContain('budget.unmeasured_run_usd');
    fx.cleanup();
  }
  fx = makeFixture();
});

it('AC3 refuses to start a session at or above the ceiling', async () => {
  fx = makeFixture({ budget: '1' });
  fx.chain(historyTo('implementing'));
  workflow(fx.cwd, schemas, 'next', [spec]);
  fx.runs({ 'a-implementer.json': record(1) });
  const { calls, launcher } = recorder(0.1);
  const before = fx.ledger();
  await expect(
    runCommand(fx.cwd, schemas, ['implementer', spec, '--tool', 'claude'], { launcher, env }),
  ).rejects.toMatchObject({ exitCode: 1, message: expect.stringMatching(/\$1.*\$1/) });
  expect(calls).toHaveLength(0);
  expect(fx.ledger()).toBe(before);
});

it('AC4 blocks after a session from implementing', async () => {
  fx = makeFixture({ budget: '1' });
  fx.chain(historyTo('implementing'));
  workflow(fx.cwd, schemas, 'next', [spec]);
  const { calls, launcher } = recorder(1.42);
  const out = await runCommand(fx.cwd, schemas, ['implementer', spec, '--tool', 'claude'], {
    launcher,
    env,
  });
  expect(calls).toHaveLength(1);
  expect(out.exitCode).toBe(1);
  expect(out.blocked).toBe(true);
  expect(out.diagnostic).toContain('budget');
  const events = verify(fx.cwd, spec);
  const last = events.at(-1);
  expect(last).toMatchObject({
    from: 'implementing',
    to: 'blocked',
    failure: 'budget',
    spend_usd: 1.42,
    ceiling_usd: 1,
  });
  expect(events.filter((event) => event.failure === 'budget')).toHaveLength(1);
  expect(fx.cli(['ledger', 'verify', spec]).status).toBe(0);
});

it.each([
  ['validating', 'validator'],
  ['reviewing', 'pr-reviewer'],
] as const)('AC4 blocks after a session from %s', async (state, role) => {
  fx = makeFixture({ budget: '1' });
  fx.chain(historyTo(state));
  workflow(fx.cwd, schemas, 'next', [spec]);
  const { launcher } = recorder(1.4);
  const out = await runCommand(fx.cwd, schemas, [role, spec, '--tool', 'claude'], {
    launcher,
    env,
  });
  expect(out.exitCode).toBe(1);
  expect(verify(fx.cwd, spec).at(-1)).toMatchObject({
    from: state,
    to: 'blocked',
    failure: 'budget',
    spend_usd: 1.4,
    ceiling_usd: 1,
  });
});

it('AC4 does not block while spend stays below the ceiling', async () => {
  fx = makeFixture({ budget: '2' });
  fx.chain(historyTo('implementing'));
  workflow(fx.cwd, schemas, 'next', [spec]);
  const before = fx.ledger();
  const { launcher } = recorder(0.4);
  const out = await runCommand(fx.cwd, schemas, ['implementer', spec, '--tool', 'claude'], {
    launcher,
    env,
  });
  expect(out.blocked).toBe(false);
  expect(fx.ledger()).toBe(before);
});

const usageCases: [string, [string[], RegExp][]][] = [
  [
    'budget',
    [
      [['budget', 'SPEC-9'], /SPEC-NNN/],
      [['budget'], /usage/],
      [['budget', spec, 'extra'], /usage/],
    ],
  ],
  [
    'raise-challenge',
    [
      [['raise-challenge', 'bad', '--usd', '1'], /SPEC-NNN/],
      [['raise-challenge', spec], /usage/],
      [['raise-challenge', spec, '--usd'], /usage/],
      [['raise-challenge', spec, '--usd', '0'], /positive/],
      [['raise-challenge', spec, '--usd', '-3'], /positive/],
      [['raise-challenge', spec, '--usd', 'abc'], /positive/],
      [['raise-challenge', spec, '--usd', '1', '--more'], /usage/],
      [['raise-challenge', spec, '--other', '1'], /usage/],
    ],
  ],
  [
    'raise',
    [
      [['raise', 'nope'], /SPEC-NNN/],
      [['raise', spec, 'extra'], /usage/],
      [['raise'], /usage/],
    ],
  ],
];

it.each(usageCases)('AC8 reports %s usage errors with exit 2', (_name, cases) => {
  fx = makeFixture();
  for (const [args, message] of cases) {
    const out = fx.cli(args, '');
    expect(out.status, args.join(' ')).toBe(2);
    expect(String(out.stderr)).toMatch(message);
  }
});

it('AC2 counts two runs at the same tip and never overwrites a record', async () => {
  fx = makeFixture({ budget: '5' });
  fx.chain(historyTo('implementing'));
  workflow(fx.cwd, schemas, 'next', [spec]);
  const fixed = new Date('2026-12-18T10:00:00Z');
  const { launcher } = recorder(1);
  for (let i = 0; i < 2; i++)
    await runCommand(fx.cwd, schemas, ['implementer', spec, '--tool', 'claude'], {
      launcher,
      env,
      now: () => fixed,
    });
  const dir = join(fx.cwd, '.factory/runs', spec);
  const files = readdirSync(dir);
  expect(files.filter((name) => !name.endsWith('.settings.json'))).toHaveLength(2);
  expect(files.filter((name) => name.endsWith('.settings.json'))).toHaveLength(2);
  expect(files.some((name) => /-20261218T100000Z-[0-9a-f]{4}-implementer\.json$/.test(name))).toBe(
    true,
  );
  expect(report()).toMatchObject({ spend_usd: 2, remaining_usd: 3 });
});
