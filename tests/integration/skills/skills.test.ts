import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const cli = join(root, 'scripts/factory.ts');
let tmp: string;

const run = (args: string[], cwd = root) =>
  spawnSync(process.execPath, [cli, 'skills', ...args], { cwd, encoding: 'utf8' });

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'skills-int-'));
  cpSync(join(root, 'skills'), join(tmp, 'skills'), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function edit(role: string, change: (text: string) => string) {
  const file = join(tmp, 'skills', role, 'SKILL.md');
  writeFileSync(file, change(readFileSync(file, 'utf8')));
}

it('AC1 passes on the repository skills', () => {
  const out = run(['check']);
  expect(out.status).toBe(0);
  expect(out.stderr).toBe('');
});

it('AC2 reports one diagnostic per defect and exits 1', () => {
  const cases: [string, (t: string) => string, RegExp][] = [
    ['planner', (t) => t.replace('name: planner', 'name: x'), /skill planner: name "x"/],
    ['implementer', (t) => t.replace('1.1.0', 'one'), /skill implementer: version "one"/],
    ['validator', (t) => t.replace('## Never', '## Other'), /skill validator: section "## Never"/],
    ['reviewer', (t) => `${t}${'x'.repeat(9000)}`, /skill reviewer: is \d+ bytes/],
    ['pr-reviewer', (t) => t.replaceAll('`pr`', '`q`'), /skill pr-reviewer: .*field `pr`/],
    [
      'planner',
      (t) => `${t}| R-01 | x | y |\n`,
      /skill planner: body line \d+ is a rule table row/,
    ],
  ];
  for (const [role, change, expected] of cases) {
    cpSync(join(root, 'skills'), join(tmp, 'skills'), { recursive: true });
    edit(role, change);
    const out = run(['check', '--dir', join(tmp, 'skills')]);
    expect(out.status).toBe(1);
    expect(out.stderr.trim().split('\n')).toHaveLength(1);
    expect(out.stderr).toMatch(expected);
  }
});

it('AC2 reports a missing skill', () => {
  rmSync(join(tmp, 'skills', 'validator'), { recursive: true });
  const out = run(['check', '--dir', join(tmp, 'skills')]);
  expect(out.status).toBe(1);
  expect(out.stderr).toMatch(/skill validator: .*does not exist/);
});

it('AC7 names the problem before the usage line', () => {
  const cases: [string[], string][] = [
    [['bogus'], 'unknown subcommand: bogus'],
    [['lint'], 'unknown subcommand: lint'],
    [['check', 'extra-arg'], 'unexpected argument: extra-arg'],
    [['check', '--unknown-flag'], 'unknown option: --unknown-flag'],
    [['check', '--dir'], '--dir needs a path'],
  ];
  for (const [args, line] of cases) {
    const out = run(args);
    expect(out.status).toBe(2);
    expect(out.stderr.split('\n')[0]).toBe(line);
    expect(out.stderr).toMatch(/usage: factory.ts skills check/);
  }
});

it('AC7 refuses unknown subcommands and extra arguments with exit 2', () => {
  for (const args of [
    [],
    ['list'],
    ['check', 'extra'],
    ['check', '--dir'],
    ['check', '--x', 'y'],
  ]) {
    const out = run(args);
    expect(out.status).toBe(2);
    expect(out.stderr).toMatch(/usage: factory.ts skills check/);
  }
});
