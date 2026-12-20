import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transition } from '../../../src/ledger/index.ts';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
const factory = path.join(repo, 'scripts/factory.ts');
const scratch: string[] = [];

type CliOut = { code: number; stdout: string; stderr: string };
type Packet = Record<string, unknown>;

const READY = { status: 'READY', files: [], gates: [], deviations: [] };
const VALIDATED = {
  verdict: 'VALIDATED',
  criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
};
const BAD_BINDINGS = [
  ['role', 'validator'],
  ['model', 'wrong-model'],
  ['spec', 'SPEC-010'],
  ['head_sha', '0'.repeat(40)],
] as const;

async function fixture(armed = true) {
  const root = await mkdtemp(path.join(tmpdir(), 'spec-009-'));
  scratch.push(root);
  await mkdir(path.join(root, 'docs/specs'), { recursive: true });
  await mkdir(path.join(root, 'schemas'), { recursive: true });
  await mkdir(path.join(root, '.factory'), { recursive: true });
  await writeFile(path.join(root, '.gitignore'), '.factory/\ndocs/ledger/\n');
  await writeFile(
    path.join(root, 'docs/specs/TEMPLATE.md'),
    await readFile(path.join(repo, 'docs/specs/TEMPLATE.md')),
  );
  await writeFile(path.join(root, 'models.yaml'), await readFile(path.join(repo, 'models.yaml')));
  await writeFile(path.join(root, 'factory.yaml'), `armed: ${armed}\n`);
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      scripts: { 'gate:fast': 'node gate.js fast', 'gate:full': 'node gate.js full' },
    }),
  );
  await writeFile(
    path.join(root, 'gate.js'),
    `import { appendFileSync } from 'node:fs';\nappendFileSync('.factory/gates.log', process.argv[2] + '\\n');\nprocess.exit(Number(process.env.GATE_EXIT ?? 0));\n`,
  );
  for (const name of ['packet.v1.json', 'result.v1.json', 'ledger-event.v1.json']) {
    await writeFile(
      path.join(root, `schemas/${name}`),
      await readFile(path.join(repo, `schemas/${name}`)),
    );
  }
  await exec('git', ['init', '-q', '-b', 'work'], { cwd: root });
  await exec('git', ['config', 'user.name', 'Acceptance'], { cwd: root });
  await exec('git', ['config', 'user.email', 'acceptance@example.invalid'], { cwd: root });
  await writeFile(path.join(root, 'README.md'), 'fixture\n');
  await exec('git', ['add', '.'], { cwd: root });
  await exec('git', ['commit', '-qm', 'chore: initialize fixture'], { cwd: root });
  return root;
}

async function cli(root: string, args: string[], env?: NodeJS.ProcessEnv): Promise<CliOut> {
  try {
    const result = await exec(process.execPath, [factory, ...args], {
      cwd: root,
      timeout: 8000,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: (e.stdout ?? '').trim(), stderr: (e.stderr ?? '').trim() };
  }
}

function newSpec(root: string, id: string, slug: string, issue: number) {
  const title = slug.charAt(0).toUpperCase() + slug.slice(1);
  return cli(root, ['new', id, slug, '--title', title, '--milestone', 'M2', '--issue', `${issue}`]);
}

async function createDraft(root: string) {
  const out = await newSpec(root, 'SPEC-009', 'workflow', 12);
  if (out.code !== 0) throw new Error(`factory new failed: ${out.stderr}`);
  const file = path.join(root, 'docs/specs/SPEC-009-workflow.md');
  const text = (await readFile(file, 'utf8')).replace(
    /## Expected files[\s\S]*?\n## Non-goals/,
    '## Expected files\n\n- `scripts/factory.ts`\n- `src/workflow/**`\n- `src/ledger/**`\n- `src/specs/**`\n- `README.md`\n- `tests/unit/workflow/**`\n- `tests/integration/workflow/**`\n- `tests/integration/ledger/**`\n- `tests/acceptance/SPEC-009/**`\n\n## Non-goals',
  );
  await writeFile(file, text);
  await exec('git', ['add', '.'], { cwd: root });
  await exec('git', ['commit', '-qm', 'docs(spec-009): declare expected paths'], { cwd: root });
}

async function approve(root: string) {
  try {
    await readFile(path.join(root, 'docs/specs/SPEC-009-workflow.md'));
  } catch {
    await createDraft(root);
  }
  const checked = await cli(root, ['check', 'docs/specs/SPEC-009-workflow.md']);
  if (checked.code !== 0) throw new Error(`factory check failed: ${checked.stderr}`);
  const status = JSON.parse((await cli(root, ['status', 'SPEC-009'])).stdout || '{}') as {
    tip?: string;
  };
  if (!status.tip) throw new Error('draft status did not provide a ledger tip');
  await transition(root, {
    spec: 'SPEC-009',
    issue: 12,
    prev: status.tip,
    to: 'approved',
    internal: true,
  });
}

async function nextPacket(root: string, rail = 'openai'): Promise<Packet> {
  const out = await cli(root, ['next', 'SPEC-009', '--rail', rail]);
  if (out.code !== 0) throw new Error(`factory next failed: ${out.stderr}`);
  return JSON.parse(out.stdout) as Packet;
}

async function writeResult(root: string, packet: Packet, extra: Record<string, unknown>) {
  const resultPath = String(packet.result_path);
  await mkdir(path.dirname(path.join(root, resultPath)), { recursive: true });
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
  const result = {
    schema: 'result.v1',
    spec: 'SPEC-009',
    role: packet.role,
    model: packet.model,
    tool: 'acceptance fixture',
    head_sha: head,
    started_at: new Date().toISOString(),
    duration_ms: 1,
    ...extra,
  };
  await writeFile(path.join(root, resultPath), JSON.stringify(result));
}

async function commit(root: string, message: string, files: string[]) {
  await exec('git', ['add', ...files], { cwd: root });
  await exec('git', ['commit', '-qm', message], { cwd: root });
}

function submit(root: string, opts: string[] = [], env?: NodeJS.ProcessEnv): Promise<CliOut> {
  return cli(root, ['submit', 'SPEC-009', ...opts], env);
}

function gateLog(root: string): Promise<string> {
  return readFile(path.join(root, '.factory/gates.log'), 'utf8').catch(() => '');
}

async function ledgerEvents(root: string): Promise<Packet[]> {
  const text = await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Packet);
}

/** An approved fixture whose implementer has submitted READY, and the validator's packet. */
async function readyFixture() {
  const root = await fixture();
  await approve(root);
  const implementer = await nextPacket(root);
  await writeResult(root, implementer, READY);
  const readyCode = (await submit(root)).code;
  return { root, readyCode, validator: await nextPacket(root) };
}

/** Writes and commits the acceptance-only evidence file the validator produces. */
async function acceptanceEvidence(root: string) {
  await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
  await writeFile(path.join(root, 'tests/acceptance/SPEC-009/acceptance.test.ts'), 'export {};\n');
  await commit(root, 'test(spec-009): add acceptance evidence', [
    'tests/acceptance/SPEC-009/acceptance.test.ts',
  ]);
}

afterAll(async () => {
  await Promise.all(scratch.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it('AC1 creates one checkable draft and refuses a duplicate ID without overwriting', async () => {
  const root = await fixture();
  expect((await newSpec(root, 'SPEC-009', 'first', 12)).code).toBe(0);
  const target = path.join(root, 'docs/specs/SPEC-009-first.md');
  const original = await readFile(target, 'utf8');
  expect((await newSpec(root, 'SPEC-009', 'second', 12)).code).toBe(1);
  expect(await readFile(target, 'utf8')).toBe(original);
  expect(await cli(root, ['check', 'docs/specs/SPEC-009-first.md'])).toMatchObject({ code: 0 });
  expect(await ledgerEvents(root)).toHaveLength(1);
}, 10_000);

describe('AC2 disarmed status and refused mutations', () => {
  let status: CliOut;
  let refused: CliOut[] = [];
  let treeBefore = '';
  let treeAfter = '';
  let corrupted: CliOut;

  beforeAll(async () => {
    const root = await fixture(true);
    await createDraft(root);
    await writeFile(path.join(root, 'factory.yaml'), 'armed: false\n');
    treeBefore = (await exec('git', ['status', '--porcelain'], { cwd: root })).stdout;
    status = await cli(root, ['status', 'SPEC-009']);
    refused = [
      await newSpec(root, 'SPEC-010', 'other', 13),
      await cli(root, ['next', 'SPEC-009']),
      await submit(root),
    ];
    treeAfter = (await exec('git', ['status', '--porcelain'], { cwd: root })).stdout;
    const ledger = path.join(root, 'docs/ledger/SPEC-009.jsonl');
    await writeFile(ledger, `${await readFile(ledger, 'utf8')}broken\n`);
    corrupted = await cli(root, ['status', 'SPEC-009']);
  }, 60_000);

  it('AC2 reports verified status while disarmed', () => {
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({
      spec: 'SPEC-009',
      issue: 12,
      state: 'draft',
      armed: false,
    });
  }, 10_000);

  it('AC2 refuses mutations without gate or tree writes', () => {
    expect(refused.map((out) => out.code)).toEqual([1, 1, 1]);
    expect(treeAfter).toBe(treeBefore);
  }, 10_000);

  it('AC2 reports status as an error once the ledger is corrupted', () => {
    expect(corrupted.code).toBe(1);
  }, 10_000);
});

describe('AC3 draft refusal and OpenAI assignment reuse', () => {
  let draftNext: CliOut;
  let packet: Packet;
  let repeated: Packet;
  let model: string | undefined;
  let ledgerCount = 0;

  beforeAll(async () => {
    const root = await fixture();
    await createDraft(root);
    draftNext = await cli(root, ['next', 'SPEC-009', '--rail', 'openai']);
    await approve(root);
    packet = await nextPacket(root);
    repeated = await nextPacket(root);
    const config = await readFile(path.join(root, 'models.yaml'), 'utf8');
    model = config.match(/openai:[\s\S]*?implementer:\s*\n\s*model:\s*([^\n]+)/)?.[1]?.trim();
    ledgerCount = (await ledgerEvents(root)).length;
  }, 60_000);

  it('AC3 refuses draft assignment before approval', () => {
    expect(draftNext.code).toBe(1);
  }, 10_000);

  it('AC3 reuses the same OpenAI implementer assignment after approval', () => {
    expect(repeated).toEqual(packet);
  }, 10_000);

  it('AC3 assigns the OpenAI implementer packet with its paths', () => {
    expect(packet).toMatchObject({
      schema: 'packet.v1',
      spec: 'SPEC-009',
      issue: 12,
      role: 'implementer',
      rail: 'openai',
      model,
    });
    expect(packet.base_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(packet.result_path).toEqual(expect.stringMatching(/^\.factory\/results\/SPEC-009\//));
    expect(packet.writes).toContain('src/workflow/**');
  }, 10_000);

  it('AC3 records the draft, approval and one assignment in the ledger', () => {
    expect(ledgerCount).toBe(3);
  }, 10_000);
});

describe('AC4 submit rejects bad bindings, undeclared paths and replay', () => {
  const bindings: { field: string; code: number; ledgerUnchanged: boolean; gates: string }[] = [];
  let malformed: CliOut;
  let undeclared: CliOut;
  let gatesAfterUndeclared = '';
  let declared: CliOut;
  let gatesAfterDeclared = '';
  let replay: CliOut;
  let gatesAfterReplay = '';

  beforeAll(async () => {
    const root = await fixture();
    await approve(root);
    const packet = await nextPacket(root);
    const ledgerPath = path.join(root, 'docs/ledger/SPEC-009.jsonl');
    for (const [field, bad] of BAD_BINDINGS) {
      await writeResult(root, packet, { ...READY, [field]: bad });
      const before = await readFile(ledgerPath, 'utf8');
      const out = await submit(root);
      bindings.push({
        field,
        code: out.code,
        ledgerUnchanged: (await readFile(ledgerPath, 'utf8')) === before,
        gates: await gateLog(root),
      });
    }
    const malformedPath = String(packet.result_path);
    await writeFile(path.join(root, malformedPath), '{');
    malformed = await submit(root);
    await writeFile(path.join(root, 'outside.txt'), 'outside\n');
    await commit(root, 'feat(spec-009): add undeclared file', ['outside.txt']);
    await writeResult(root, packet, READY);
    undeclared = await submit(root);
    gatesAfterUndeclared = await gateLog(root);
    await writeResult(root, packet, {
      ...READY,
      deviations: [{ path: 'outside.txt', reason: 'fixture deviation' }],
    });
    declared = await submit(root);
    gatesAfterDeclared = await gateLog(root);
    replay = await submit(root);
    gatesAfterReplay = await gateLog(root);
  }, 60_000);

  it.each(BAD_BINDINGS.map(([field]) => field))(
    'AC4 rejects a bad %s binding before gates or ledger writes',
    (field) => {
      const row = bindings.find((binding) => binding.field === field);
      expect(row?.code).toBe(1);
      expect(row?.ledgerUnchanged).toBe(true);
      expect(row?.gates).toBe('');
    },
    10_000,
  );

  it('AC4 rejects a malformed result file', () => {
    expect(malformed.code).toBe(1);
  }, 10_000);

  it('AC4 rejects an undeclared changed path before gates run', () => {
    expect(undeclared.code).toBe(1);
    expect(gatesAfterUndeclared).toBe('');
  }, 10_000);

  it('AC4 accepts the declared deviation and runs the gate once', () => {
    expect(declared.code).toBe(0);
    expect(gatesAfterDeclared).toContain('fast');
  }, 10_000);

  it('AC4 rejects a replayed result without gate runs or ledger writes', () => {
    expect(replay.code).toBe(1);
    expect(gatesAfterReplay).toBe(gatesAfterDeclared);
  }, 10_000);
});

describe.each([
  ['failure', 1, 'blocked'],
  ['passing', 0, 'validating'],
] as const)(
  'AC5 records actual fast gate %s evidence with the declared deviation',
  (_l, exit, state) => {
    let submitted: CliOut;
    let gates = '';
    let last: Packet | undefined;
    let validator: Packet | undefined;

    beforeAll(async () => {
      const root = await fixture();
      await approve(root);
      const packet = await nextPacket(root);
      await writeFile(path.join(root, 'outside.txt'), 'deviation\n');
      await commit(root, 'feat(spec-009): add declared deviation', ['outside.txt']);
      await writeResult(root, packet, {
        status: 'READY',
        files: ['outside.txt'],
        gates: [{ name: 'gate:fast', status: 'pass' }],
        deviations: [{ path: 'outside.txt', reason: 'acceptance evidence fixture' }],
      });
      submitted = await submit(root, [], { GATE_EXIT: String(exit) });
      gates = await gateLog(root);
      last = (await ledgerEvents(root)).at(-1);
      if (exit === 0) validator = await nextPacket(root);
    }, 60_000);

    it('AC5 reports the actual fast gate exit code', () => {
      expect(submitted.code).toBe(exit === 0 ? 0 : 1);
    }, 10_000);

    it('AC5 runs the fast gate', () => {
      expect(gates).toContain('fast');
    }, 10_000);

    it('AC5 records the gate result and the declared deviation in the ledger', () => {
      expect(last).toMatchObject({
        to: state,
        gate: 'gate:fast',
        exit_code: exit,
        deviations: [{ path: 'outside.txt' }],
      });
    }, 10_000);

    if (exit === 0) {
      it('AC5 hands the validator the spec alone and the acceptance suite as its write', () => {
        expect(validator).toMatchObject({
          role: 'validator',
          reads: expect.arrayContaining(['docs/specs/SPEC-009-workflow.md']),
        });
        expect(validator?.reads).toHaveLength(1);
        expect(validator?.writes).toEqual(['tests/acceptance/SPEC-009/**']);
      }, 10_000);
    }
  },
);

describe('AC6 acceptance-only delivery', () => {
  let validation: CliOut;
  let gates = '';
  let last: Packet | undefined;

  beforeAll(async () => {
    const { root, validator } = await readyFixture();
    await acceptanceEvidence(root);
    await writeResult(root, validator, VALIDATED);
    validation = await submit(root, [], { GATE_EXIT: '1' });
    gates = await gateLog(root);
    last = (await ledgerEvents(root)).at(-1);
  }, 60_000);

  it('AC6 accepts acceptance-only descendant commits', () => {
    expect(validation.code).toBe(1);
    expect(gates).toContain('full');
  }, 10_000);

  it('AC6 records failed full gates', () => {
    expect(last).toMatchObject({ to: 'blocked', gate: 'gate:full', exit_code: 1, round: 1 });
  }, 10_000);
});

describe('AC6 mixed commits', () => {
  let submitted: CliOut;
  let gates = '';

  beforeAll(async () => {
    const { root, validator } = await readyFixture();
    await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
    await writeFile(path.join(root, 'tests/acceptance/SPEC-009/evidence.test.ts'), 'export {};\n');
    await writeFile(path.join(root, 'outside.txt'), 'mixed\n');
    await commit(root, 'test(spec-009): mixed delivery', [
      'tests/acceptance/SPEC-009/evidence.test.ts',
      'outside.txt',
    ]);
    await writeResult(root, validator, VALIDATED);
    submitted = await submit(root);
    gates = await gateLog(root);
  }, 60_000);

  it('AC6 rejects mixed commits', () => {
    expect(submitted.code).toBe(1);
  }, 10_000);

  it('AC6 runs no gate after a mixed commit is rejected', () => {
    expect(gates).toBe('fast\n');
  }, 10_000);
});

describe.each([
  ['APPROVED', 'awaiting_merge', false],
  ['CHANGES_REQUESTED', 'implementing', false],
  ['APPROVED', 'reviewing', true],
] as const)('AC7 routes %s and enforces the validated HEAD', (verdict, state, stale) => {
  let readyCode = -1;
  let validatedCode = -1;
  let reviewer: Packet = {};
  let reviewCode = -1;
  let statusStdout = '';
  let last: Packet | undefined;
  let testedSha = '';

  beforeAll(async () => {
    const { root, readyCode: ready, validator } = await readyFixture();
    readyCode = ready;
    await acceptanceEvidence(root);
    testedSha = (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
    await writeResult(root, validator, VALIDATED);
    validatedCode = (await submit(root)).code;
    reviewer = await nextPacket(root);
    await writeResult(root, reviewer, {
      verdict,
      findings:
        verdict === 'APPROVED'
          ? []
          : [{ file: 'README.md', line: 1, severity: 'minor', problem: 'clarify' }],
      pr: 1,
    });
    if (stale) {
      await writeFile(path.join(root, 'changed.txt'), 'changed\n');
      await commit(root, 'chore(spec-009): change tested head', ['changed.txt']);
    }
    reviewCode = (await submit(root)).code;
    if (!stale) {
      statusStdout = (await cli(root, ['status', 'SPEC-009'])).stdout;
      last = (await ledgerEvents(root)).at(-1);
    }
  }, 60_000);

  it('AC7 accepts the ready implementation and the validated HEAD', () => {
    expect(readyCode).toBe(0);
    expect(validatedCode).toBe(0);
    expect(reviewer).toMatchObject({ role: 'pr-reviewer', writes: [] });
  }, 10_000);

  if (stale) {
    it('AC7 refuses a review once the tested HEAD has changed', () => {
      expect(reviewCode).toBe(1);
    }, 10_000);
  } else {
    it('AC7 routes the review verdict to the expected state', () => {
      expect(reviewCode).toBe(0);
      expect(JSON.parse(statusStdout)).toMatchObject({ state });
    }, 10_000);

    if (verdict === 'APPROVED') {
      it('AC7 records the validated SHA when the review is approved', () => {
        expect(last).toMatchObject({ to: 'awaiting_merge', sha: testedSha });
      }, 10_000);
    }
  }
});

it('AC8 treats a missing specs directory as empty and reports ENOTDIR with exit 2', async () => {
  const missing = await fixture();
  await rm(path.join(missing, 'docs/specs'), { recursive: true, force: true });
  expect(await cli(missing, ['check'])).toMatchObject({ code: 0 });
  const regular = await fixture();
  await rm(path.join(regular, 'docs/specs'), { recursive: true, force: true });
  await writeFile(path.join(regular, 'docs/specs'), 'file\n');
  const result = await cli(regular, ['check']);
  expect(result.code).toBe(2);
  expect(`${result.stdout}\n${result.stderr}`).toContain('docs/specs');
}, 10_000);
