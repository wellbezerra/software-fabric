import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { recoverTransition, transition, verifyHistory } from '../../../src/ledger/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const spec = 'SPEC-009';
const issue = 12;
const dir = `tests/acceptance/${spec}`;
let cwd: string;

function factory(...args: string[]) {
  return spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function commit(path: string) {
  git('add', '--', path);
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'fix');
  return git('rev-parse', 'HEAD');
}

const ledger = () => readFileSync(join(cwd, `docs/ledger/${spec}.jsonl`), 'utf8');
const events = () => verifyHistory(cwd, spec).events;

interface Packet {
  result_path: string;
  model: string;
  role: string;
  writes: string[];
  recover?: string;
}

function next(...extra: string[]) {
  const result = factory('next', spec, ...extra);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Packet;
}

function writeResult(packet: Packet, fields: Record<string, unknown>) {
  const target = join(cwd, packet.result_path);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(
    target,
    JSON.stringify({
      schema: 'result.v1',
      spec,
      role: packet.role,
      model: packet.model,
      tool: 'test',
      head_sha: git('rev-parse', 'HEAD'),
      started_at: '2026-12-18T10:00:00Z',
      duration_ms: 1,
      ...fields,
    }),
  );
}

const ready = { status: 'READY', files: [], gates: [], deviations: [] };
const criteria = (status: 'pass' | 'fail') =>
  Array.from({ length: 8 }, (_, i) => ({
    id: `AC${i + 1}`,
    status,
    duration_ms: 1,
    ...(status === 'fail' ? { evidence: { command: 'x', exit_code: 1, output: 'x' } } : {}),
  }));
const validated = { verdict: 'VALIDATED', criteria: criteria('pass') };
const rejected = { verdict: 'REJECTED', criteria: criteria('fail') };

/** Approves the spec and delivers the implementation, so it waits in validating. */
function buildValidating() {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  transition(cwd, {
    spec,
    issue,
    prev: verifyHistory(cwd, spec).tip,
    to: 'approved',
    internal: true,
  });
  writeResult(next(), ready);
  expect(factory('submit', spec).status).toBe(0);
}

/** Blocks the first validation round, optionally classified. */
function buildBlocked(failure?: 'test' | 'implementation') {
  buildValidating();
  writeResult(next(), rejected);
  const blocked = factory('submit', spec, ...(failure ? ['--failure', failure] : []));
  expect(blocked.status, blocked.stderr).toBe(1);
  expect(blocked.stderr).not.toContain('refus');
  expect(events().at(-1)?.to).toBe('blocked');
}

function acceptanceCommit(name: string) {
  mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, dir, name), 'export {};\n');
  return commit(dir);
}

const fixtureModels = readFileSync(join(root, 'models.yaml'), 'utf8').replace(
  /(validator:\n {6}model: )claude-opus-5-5/,
  '$1claude-haiku-5-5',
);

function setupRepo() {
  cwd = mkdtempSync(join(tmpdir(), 'factory-recover-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of ['docs/specs/TEMPLATE.md', 'docs/specs/SPEC-009-workflow-cli.md'])
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  // The fixture keeps the earlier haiku validator instead of the repository's (decision #43), so
  // these cases do not depend on which Opus model the repository validates with.
  writeFileSync(join(cwd, 'models.yaml'), fixtureModels);
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      scripts: { 'gate:fast': 'echo fast-marker', 'gate:full': 'echo full-marker' },
    }),
  );
  git('init', '-q', '-b', 'fixture');
  commit('.');
}

function buildImplementingBlocked() {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  transition(cwd, {
    spec,
    issue,
    prev: verifyHistory(cwd, spec).tip,
    to: 'approved',
    internal: true,
  });
  writeResult(next(), { status: 'BLOCKED', files: [], gates: [], deviations: [], notes: 'stuck' });
  expect(factory('submit', spec).status).toBe(1);
}

// The walks to each state take many CLI spawns, so each is built once and copied per case.
const templates = new Map<string, string>();

beforeAll(() => {
  const builds: [string, () => void][] = [
    ['validating', buildValidating],
    ['blocked', () => buildBlocked()],
    ['blocked-test', () => buildBlocked('test')],
    ['blocked-implementation', () => buildBlocked('implementation')],
    ['blocked-implementing', buildImplementingBlocked],
  ];
  for (const [key, build] of builds) {
    setupRepo();
    templates.set(key, cwd); // tracked before the build, so a failing build is still cleaned up
    build();
  }
}, 120_000);

afterAll(() => {
  for (const path of templates.values()) rmSync(path, { recursive: true, force: true });
});

function fromTemplate(key: string) {
  const source = templates.get(key);
  if (!source) throw new Error(`missing template ${key}`);
  cwd = mkdtempSync(join(tmpdir(), 'factory-recover-'));
  cpSync(source, cwd, { recursive: true });
}

const validating = () => fromTemplate('validating');
const blockedByValidation = (failure?: 'test' | 'implementation') =>
  fromTemplate(failure ? `blocked-${failure}` : 'blocked');

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('AC1 recovers a rejected validation with a fresh validator in one write', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--rail', 'openai');
  expect(packet).toMatchObject({ role: 'validator', recover: 'test', writes: [`${dir}/**`] });
  expect(next('--recover', 'test', '--rail', 'openai')).toEqual(packet);
  expect(factory('next', spec).status).toBe(1);
});

it('AC1 submits a recovered validation in one write', () => {
  blockedByValidation();
  const blocked = events().at(-1);
  const packet = next('--recover', 'test', '--rail', 'openai');
  const sha = acceptanceCommit('fixed.ts');
  writeResult(packet, validated);
  const done = factory('submit', spec);
  expect(done.status, done.stderr).toBe(0);
  // Count the gate's own output lines, not npm's script banner, so -s and non-silent runs agree.
  expect(done.stderr.split('\n').filter((line) => line.trim() === 'full-marker')).toHaveLength(1);
  const [recovery, outcome] = events().slice(-2);
  expect(recovery).toMatchObject({
    from: 'blocked',
    to: 'validating',
    failure: 'test',
    sha,
    round: 2,
  });
  expect(recovery?.validatorAssignment).toBeTruthy();
  expect(recovery?.validatorAssignment).not.toBe(blocked?.validatorAssignment);
  expect(outcome).toMatchObject({
    from: 'validating',
    to: 'reviewing',
    gate: 'gate:full',
    exit_code: 0,
    round: 2,
    sha,
    model: packet.model,
  });
  expect(events()).toHaveLength(7);
});

it('AC1 records a rejected recovered validation as blocked again', () => {
  blockedByValidation('test');
  const packet = next('--recover', 'test', '--rail', 'openai');
  acceptanceCommit('fixed.ts');
  writeResult(packet, rejected);
  expect(factory('submit', spec, '--failure', 'test').status).toBe(1);
  expect(
    events()
      .slice(-2)
      .map((event) => event.to),
  ).toEqual(['validating', 'blocked']);
  expect(events().at(-1)).toMatchObject({ failure: 'test', round: 2 });
});

it('AC1 allows a second recovery on either rail with the same validator model', () => {
  blockedByValidation('test');
  const packet = next('--recover', 'test', '--rail', 'openai');
  acceptanceCommit('fixed.ts');
  writeResult(packet, rejected);
  expect(factory('submit', spec, '--failure', 'test').status).toBe(1);
  // Earlier validators no longer exclude a recovery validator; only the implementer does.
  const again = factory('next', spec, '--recover', 'test', '--rail', 'openai');
  expect(again.status, again.stderr).toBe(0);
  expect(JSON.parse(again.stdout)).toMatchObject({ role: 'validator', model: packet.model });
});

it('AC2 recovers a block from implementing', () => {
  fromTemplate('blocked-implementing');
  expect(factory('next', spec, '--recover', 'test').status).toBe(1);
  const packet = next('--recover', 'implementation');
  expect(packet).toMatchObject({ role: 'implementer', recover: 'implementation' });
  expect(packet.writes).toContain('src/workflow/**');
  writeResult(packet, ready);
  const fixed = factory('submit', spec);
  expect(fixed.status, fixed.stderr).toBe(0);
  expect(fixed.stderr).toContain('fast-marker');
  expect(
    events()
      .slice(-2)
      .map((event) => [event.from, event.to, event.gate]),
  ).toEqual([
    ['blocked', 'implementing', undefined],
    ['implementing', 'validating', 'gate:fast'],
  ]);
});

it('AC2 recovers a block classified implementation', () => {
  blockedByValidation('implementation');
  expect(factory('next', spec, '--recover', 'test').status).toBe(1);
  const packet = next('--recover', 'implementation');
  writeFileSync(join(cwd, 'README.md'), 'fix\n');
  commit('README.md');
  writeResult(packet, ready);
  expect(factory('submit', spec).status).toBe(0);
  expect(events().slice(-2)).toMatchObject([
    { from: 'blocked', to: 'implementing', failure: 'implementation' },
    { from: 'implementing', to: 'validating', round: 2 },
  ]);
});

it('AC2 refuses an implementation correction that leaves HEAD unchanged', () => {
  blockedByValidation('implementation');
  const packet = next('--recover', 'implementation');
  writeResult(packet, ready);
  const before = ledger();
  expect(factory('submit', spec).status).toBe(1);
  expect(ledger()).toBe(before);
});

it('AC3 refuses wrong classes, budget blocks and other states without a write', () => {
  validating();
  const refuse = (...args: string[]) => {
    const before = ledger();
    const result = factory('next', spec, ...args);
    expect(result.status).toBe(1);
    expect(ledger()).toBe(before);
    return result.stderr;
  };
  expect(refuse('--recover', 'test')).toContain('requires a blocked spec');
  writeResult(next(), rejected);
  expect(factory('submit', spec, '--failure', 'test').status).toBe(1);
  expect(refuse('--recover', 'implementation')).toContain('blocked as test');
  expect(refuse()).toContain('blocked');
  expect(factory('submit', spec).status).toBe(1);
});

it('AC3 refuses a budget block and a block from implementing for test recovery', () => {
  fromTemplate('blocked-implementing');
  let before = ledger();
  const test = factory('next', spec, '--recover', 'test');
  expect(test.status).toBe(1);
  expect(test.stderr).toContain('blocked from implementing');
  expect(ledger()).toBe(before);
  transition(cwd, {
    spec,
    issue,
    prev: verifyHistory(cwd, spec).tip,
    to: 'implementing',
  });
  transition(cwd, {
    spec,
    issue,
    prev: verifyHistory(cwd, spec).tip,
    to: 'blocked',
    failure: 'budget',
    budget: { spend: 10, ceiling: 5 },
  });
  before = ledger();
  for (const kind of ['test', 'implementation']) {
    const result = factory('next', spec, '--recover', kind);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('budget');
    expect(ledger()).toBe(before);
  }
});

it('SPEC-056 reuses the earlier validator model in a fresh session and submits it', () => {
  blockedByValidation();
  const round1 = events().findLast((event) => event.role === 'validator');
  const packet = next('--recover', 'test');
  expect(packet).toMatchObject({ role: 'validator', model: round1?.model });
  acceptanceCommit('fixed.ts');
  writeResult(packet, validated);
  const done = factory('submit', spec);
  expect(done.status, done.stderr).toBe(0);
  expect(done.stderr).not.toContain('earlier validator');
  expect(events().at(-2)?.validatorAssignment).not.toBe(events().at(-4)?.validatorAssignment);
});

it('AC5 refuses a test recovery that touches files outside the acceptance directory', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--rail', 'openai');
  mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(join(cwd, dir, 'fixed.ts'), 'export {};\n');
  writeFileSync(join(cwd, 'README.md'), 'extra\n');
  git('add', '-A');
  git('-c', 'user.name=F', '-c', 'user.email=f@e.test', 'commit', '-qm', 'mixed');
  writeResult(packet, validated);
  const before = ledger();
  const refused = factory('submit', spec);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('may change only');
  expect(ledger()).toBe(before);
});

it('AC5 refuses a test recovery that leaves HEAD unchanged', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--rail', 'openai');
  writeResult(packet, validated);
  const before = ledger();
  const refused = factory('submit', spec);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('must move HEAD');
  expect(ledger()).toBe(before);
});

it('appends neither event when the second cannot be written', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--rail', 'openai');
  acceptanceCommit('fixed.ts');
  writeResult(packet, validated);
  const before = ledger();
  const wrongRole = {
    schema: 'result.v1',
    spec,
    role: 'implementer',
    model: 'x',
    tool: 'test',
    head_sha: git('rev-parse', 'HEAD'),
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1,
    status: 'READY',
    files: [],
    gates: [],
    deviations: [],
  };
  expect(() =>
    recoverTransition(
      cwd,
      {
        spec,
        issue,
        prev: verifyHistory(cwd, spec).tip,
        to: 'validating',
        failure: 'test',
        validatorAssignment: 'fresh',
      },
      { spec, issue, to: 'reviewing', result: wrongRole },
    ),
  ).toThrow('wrong result role');
  expect(ledger()).toBe(before);
  expect(factory('submit', spec).status).toBe(0);
});

it('AC7 exits 2 for an unknown class or a missing value', () => {
  blockedByValidation();
  for (const args of [['--recover'], ['--recover', 'nope'], ['--recover', '--rail', 'openai']]) {
    const before = ledger();
    const result = factory('next', spec, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--recover');
    expect(ledger()).toBe(before);
  }
});

const large = 'claude-opus-5-6';
const packets = () => readdirSync(join(cwd, '.factory/packets', spec)).sort();

it('SPEC-033 AC1 escalates a test recovery to the large model and submits it normally', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--escalate');
  expect(packet).toMatchObject({
    role: 'validator',
    recover: 'test',
    model: large,
    escalated: true,
    rail: 'claude',
    writes: [`${dir}/**`],
  });
  expect(next('--recover', 'test', '--escalate')).toEqual(packet);
  const sha = acceptanceCommit('fixed.ts');
  writeResult(packet, validated);
  const done = factory('submit', spec);
  expect(done.status, done.stderr).toBe(0);
  const [recovery, outcome] = events().slice(-2);
  expect(recovery).toMatchObject({ from: 'blocked', to: 'validating', failure: 'test', sha });
  expect(outcome).toMatchObject({ to: 'reviewing', model: large });
});

it('SPEC-033 keeps the normal validator model without --escalate', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--rail', 'openai');
  expect(packet.model).not.toBe(large);
  expect(packet).not.toHaveProperty('escalated');
});

it('SPEC-033 escalates on the selected rail', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--escalate', '--rail', 'openai');
  expect(packet).toMatchObject({ rail: 'openai', model: 'gpt-6.2-astra', escalated: true });
});

it('SPEC-033 AC2 refuses a large model used by the implementer', () => {
  blockedByValidation();
  for (const used of ['claude-sonnet-5-5']) {
    const path = join(cwd, 'models.yaml');
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, text.replace(`large: ${large}`, `large: ${used}`));
    const before = ledger();
    const directory = existsSync(join(cwd, '.factory/packets', spec)) ? packets() : [];
    const refused = factory('next', spec, '--recover', 'test', '--escalate');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(used);
    expect(ledger()).toBe(before);
    expect(existsSync(join(cwd, '.factory/packets', spec)) ? packets() : []).toEqual(directory);
    writeFileSync(path, text);
  }
});

it('SPEC-033 refuses --escalate without --recover test with exit 2', () => {
  blockedByValidation();
  const before = ledger();
  for (const args of [
    ['--escalate'],
    ['--recover', 'implementation', '--escalate'],
    ['--escalate', '--recover', 'implementation'],
  ]) {
    const refused = factory('next', spec, ...args);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('--escalate');
  }
  expect(ledger()).toBe(before);
});

it('refuses a repeated --escalate with exit 2 and writes nothing', () => {
  blockedByValidation();
  const before = ledger();
  const refused = factory('next', spec, '--recover', 'test', '--escalate', '--escalate');
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('--escalate given twice');
  expect(ledger()).toBe(before);
});

it('reports a missing large tier through the models schema', () => {
  blockedByValidation();
  const path = join(cwd, 'models.yaml');
  writeFileSync(path, readFileSync(path, 'utf8').replace(`large: ${large}`, 'large: ""'));
  const before = ledger();
  const refused = factory('next', spec, '--recover', 'test', '--escalate');
  expect(refused.status).toBe(1);
  expect(refused.stderr + refused.stdout).toContain('/tiers/large');
  expect(ledger()).toBe(before);
});

it('SPEC-033 never reuses a stored packet with a different model', () => {
  blockedByValidation();
  const stored = next('--recover', 'test', '--rail', 'openai');
  const refused = factory('next', spec, '--recover', 'test', '--escalate');
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('conflicting');
  expect(next('--recover', 'test')).toEqual(stored);
});

it('refuses a plain recovery after an escalated packet is stored', () => {
  blockedByValidation();
  next('--recover', 'test', '--escalate', '--rail', 'openai');
  const before = ledger();
  const directory = packets();
  const refused = factory('next', spec, '--recover', 'test', '--rail', 'openai');
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('conflicting stored assignment');
  expect(ledger()).toBe(before);
  expect(packets()).toEqual(directory);
});

it('SPEC-033 rejects a result with another model than the escalated packet', () => {
  blockedByValidation();
  const packet = next('--recover', 'test', '--escalate');
  acceptanceCommit('fixed.ts');
  writeResult({ ...packet, model: 'claude-haiku-5-5' }, validated);
  expect(factory('submit', spec).status).toBe(1);
});
