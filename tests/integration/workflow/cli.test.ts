import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const spec = 'SPEC-009';
const issue = 12;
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
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    'commit',
    '-qm',
    'fixture',
  );
  return git('rev-parse', 'HEAD');
}

function approve() {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  const { tip } = verifyHistory(cwd, spec);
  transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
}

function next() {
  const result = factory('next', spec);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as { result_path: string; model: string; role: string };
}

function writeResult(packet: ReturnType<typeof next>, fields: Record<string, unknown>) {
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

function setupRepo() {
  cwd = mkdtempSync(join(tmpdir(), 'factory-workflow-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ]) {
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  }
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

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('keeps the original draft when another slug uses the same ID', () => {
  setupRepo();
  const args = ['--title', 'New workflow fixture', '--milestone', 'M2', '--issue', '99'];
  const id = 'SPEC-999';
  const created = factory('new', id, 'initial-draft', ...args);
  expect(created.status, created.stderr).toBe(0);
  expect(JSON.parse(created.stdout)).toMatchObject({
    spec: id,
    issue: 99,
    state: 'draft',
    round: null,
  });
  const file = join(cwd, 'docs/specs/SPEC-999-initial-draft.md');
  const bytes = readFileSync(file);
  expect(factory('new', id, 'duplicate-draft', ...args).status).toBe(1);
  expect(readFileSync(file)).toEqual(bytes);
  expect(verifyHistory(cwd, id).events).toHaveLength(1);
});

it('reuses an assignment and refuses a mismatched model before running the gate', () => {
  setupRepo();
  approve();
  const packet = next();
  expect(next()).toEqual(packet);
  const before = verifyHistory(cwd, spec);
  const result = {
    status: 'READY',
    files: [],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  };
  writeResult(packet, { ...result, model: 'different-model' });
  const refused = factory('submit', spec);
  expect(refused.status).toBe(1);
  expect(refused.stderr).not.toContain('fast-marker');
  expect(verifyHistory(cwd, spec)).toEqual(before);

  writeResult(packet, result);
  const submitted = factory('submit', spec);
  expect(submitted.status, submitted.stderr).toBe(0);
  expect(submitted.stderr).toContain('fast-marker');
  expect(JSON.parse(submitted.stdout)).toMatchObject({ state: 'validating', round: 1 });
  expect(factory('submit', spec).status).toBe(1);
});

const acceptanceDir = `tests/acceptance/${spec}`;

/** Delivers the implementation, so the spec waits in validating. */
function implement() {
  approve();
  writeResult(next(), { status: 'READY', files: [], gates: [], deviations: [] });
  const implementation = factory('submit', spec);
  expect(implementation.status, implementation.stderr).toBe(0);
}

/** Commits the acceptance tests and submits a passing validation. */
function validate() {
  const validator = next();
  expect(validator.role).toBe('validator');
  mkdirSync(join(cwd, acceptanceDir), { recursive: true });
  writeFileSync(join(cwd, acceptanceDir, 'fixture.ts'), 'export {};\n');
  const sha = commit(acceptanceDir);
  writeResult(validator, {
    verdict: 'VALIDATED',
    criteria: Array.from({ length: 8 }, (_, i) => ({
      id: `AC${i + 1}`,
      status: 'pass',
      duration_ms: 1,
    })),
  });
  const validation = factory('submit', spec);
  return { sha, validation };
}

// The walk to each state takes many CLI spawns, so each is built once and copied per case.
const templates: Record<'validating' | 'reviewing', string> = { validating: '', reviewing: '' };
let acceptanceSha = '';

beforeAll(() => {
  // Each directory is tracked as soon as it exists, so a failing build is still cleaned up.
  setupRepo();
  templates.validating = cwd;
  implement();
  setupRepo();
  templates.reviewing = cwd;
  implement();
  const built = validate();
  expect(built.validation.status, built.validation.stderr).toBe(0);
  acceptanceSha = built.sha;
}, 60_000);

afterAll(() => {
  for (const path of Object.values(templates))
    if (path) rmSync(path, { recursive: true, force: true });
});

function fromTemplate(key: keyof typeof templates) {
  cwd = mkdtempSync(join(tmpdir(), 'factory-workflow-'));
  cpSync(templates[key], cwd, { recursive: true });
}

it('uses the acceptance commit for validation', () => {
  fromTemplate('validating');
  const { validation } = validate();
  expect(validation.status, validation.stderr).toBe(0);
  expect(validation.stderr).toContain('full-marker');
  expect(JSON.parse(validation.stdout)).toMatchObject({ state: 'reviewing', round: 1 });
});

it('uses the acceptance commit for the final review', () => {
  fromTemplate('reviewing');
  const reviewer = next();
  expect(reviewer).toMatchObject({ role: 'pr-reviewer', writes: [] });
  writeResult(reviewer, { verdict: 'APPROVED', findings: [], pr: 1 });
  const review = factory('submit', spec);
  expect(review.status, review.stderr).toBe(0);
  expect(JSON.parse(review.stdout)).toMatchObject({ state: 'awaiting_merge' });
  expect(verifyHistory(cwd, spec).events.at(-1)).toMatchObject({ sha: acceptanceSha });
});
