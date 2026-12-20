import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { transition } from '../../../src/ledger/index.ts';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
const factory = path.join(repo, 'scripts/factory.ts');
const scratch: string[] = [];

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

async function cli(root: string, args: string[]) {
  try {
    const result = await exec(process.execPath, [factory, ...args], { cwd: root, timeout: 8000 });
    return { code: 0, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: (e.stdout ?? '').trim(), stderr: (e.stderr ?? '').trim() };
  }
}

async function createDraft(root: string) {
  const out = await cli(root, [
    'new',
    'SPEC-009',
    'workflow',
    '--title',
    'Workflow',
    '--milestone',
    'M2',
    '--issue',
    '12',
  ]);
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
  const spec = 'SPEC-009';
  try {
    await readFile(path.join(root, 'docs/specs/SPEC-009-workflow.md'));
  } catch {
    await createDraft(root);
  }
  const file = 'docs/specs/SPEC-009-workflow.md';
  const checked = await cli(root, ['check', file]);
  if (checked.code !== 0) throw new Error(`factory check failed: ${checked.stderr}`);
  const status = JSON.parse((await cli(root, ['status', spec])).stdout || '{}') as { tip?: string };
  if (!status.tip) throw new Error('draft status did not provide a ledger tip');
  await transition(root, { spec, issue: 12, prev: status.tip, to: 'approved', internal: true });
  return file;
}

async function nextPacket(root: string, rail = 'openai') {
  const out = await cli(root, ['next', 'SPEC-009', '--rail', rail]);
  if (out.code !== 0) throw new Error(`factory next failed: ${out.stderr}`);
  return JSON.parse(out.stdout) as Record<string, unknown>;
}

async function writeResult(
  root: string,
  packet: Record<string, unknown>,
  extra: Record<string, unknown>,
) {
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
  return resultPath;
}

async function commit(root: string, message: string, files: string[]) {
  await exec('git', ['add', ...files], { cwd: root });
  await exec('git', ['commit', '-qm', message], { cwd: root });
}

async function submit(
  root: string,
  _resultPath?: string,
  opts: string[] = [],
  env?: NodeJS.ProcessEnv,
) {
  try {
    const result = await exec(process.execPath, [factory, 'submit', 'SPEC-009', ...opts], {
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

async function gateLog(root: string) {
  try {
    return await readFile(path.join(root, '.factory/gates.log'), 'utf8');
  } catch {
    return '';
  }
}

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('SPEC-009 workflow commands', () => {
  it('AC1 creates one checkable draft and refuses a duplicate ID without overwriting', async () => {
    const root = await fixture();
    const first = await cli(root, [
      'new',
      'SPEC-009',
      'first',
      '--title',
      'First',
      '--milestone',
      'M2',
      '--issue',
      '12',
    ]);
    expect(first.code).toBe(0);
    const target = path.join(root, 'docs/specs/SPEC-009-first.md');
    const original = await readFile(target, 'utf8');
    const second = await cli(root, [
      'new',
      'SPEC-009',
      'second',
      '--title',
      'Second',
      '--milestone',
      'M2',
      '--issue',
      '12',
    ]);
    expect(second.code).toBe(1);
    expect(await readFile(target, 'utf8')).toBe(original);
    expect(await cli(root, ['check', 'docs/specs/SPEC-009-first.md'])).toMatchObject({ code: 0 });
    expect(
      (await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8')).trim().split('\n'),
    ).toHaveLength(1);
  }, 10_000);

  it('AC2 reports verified status while disarmed and refuses mutations without gate or tree writes', async () => {
    const root = await fixture(true);
    await createDraft(root);
    await writeFile(path.join(root, 'factory.yaml'), 'armed: false\n');
    const before = await exec('git', ['status', '--porcelain'], { cwd: root });
    const status = await cli(root, ['status', 'SPEC-009']);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({
      spec: 'SPEC-009',
      issue: 12,
      state: 'draft',
      armed: false,
    });
    expect(
      (
        await cli(root, [
          'new',
          'SPEC-010',
          'other',
          '--title',
          'Other',
          '--milestone',
          'M2',
          '--issue',
          '13',
        ])
      ).code,
    ).toBe(1);
    expect((await cli(root, ['next', 'SPEC-009'])).code).toBe(1);
    expect((await cli(root, ['submit', 'SPEC-009'])).code).toBe(1);
    expect((await exec('git', ['status', '--porcelain'], { cwd: root })).stdout).toBe(
      before.stdout,
    );
    const ledger = path.join(root, 'docs/ledger/SPEC-009.jsonl');
    await writeFile(ledger, `${await readFile(ledger, 'utf8')}broken\n`);
    expect((await cli(root, ['status', 'SPEC-009'])).code).toBe(1);
  }, 10_000);

  it('AC3 refuses draft assignment and reuses the same OpenAI implementer assignment after approval', async () => {
    const root = await fixture();
    await createDraft(root);
    expect((await cli(root, ['next', 'SPEC-009', '--rail', 'openai'])).code).toBe(1);
    await approve(root);
    const packet = await nextPacket(root);
    const repeated = await nextPacket(root);
    expect(repeated).toEqual(packet);
    const config = await readFile(path.join(root, 'models.yaml'), 'utf8');
    const model = config.match(/openai:[\s\S]*?implementer:\s*\n\s*model:\s*([^\n]+)/)?.[1]?.trim();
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
    expect(
      (await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8')).trim().split('\n'),
    ).toHaveLength(3);
  }, 10_000);

  it('AC4 rejects bad bindings, undeclared changed paths and replay before gates or ledger writes', async () => {
    const root = await fixture();
    await approve(root);
    const packet = await nextPacket(root);
    const valid = { status: 'READY', files: [], gates: [], deviations: [] };
    const ledgerPath = path.join(root, 'docs/ledger/SPEC-009.jsonl');
    for (const [field, bad] of [
      ['role', 'validator'],
      ['model', 'wrong-model'],
      ['spec', 'SPEC-010'],
      ['head_sha', '0'.repeat(40)],
    ] as const) {
      const resultPath = await writeResult(root, packet, { ...valid, [field]: bad });
      const before = await readFile(ledgerPath, 'utf8');
      expect((await submit(root, resultPath)).code).toBe(1);
      expect(await readFile(ledgerPath, 'utf8')).toBe(before);
      expect(await gateLog(root)).toBe('');
    }
    const malformed = String(packet.result_path);
    await writeFile(path.join(root, malformed), '{');
    expect((await submit(root, malformed)).code).toBe(1);
    await writeFile(path.join(root, 'outside.txt'), 'outside\n');
    await commit(root, 'feat(spec-009): add undeclared file', ['outside.txt']);
    const extra = await writeResult(root, packet, valid);
    expect((await submit(root, extra)).code).toBe(1);
    expect(await gateLog(root)).toBe('');
    const declared = await writeResult(root, packet, {
      ...valid,
      deviations: [{ path: 'outside.txt', reason: 'fixture deviation' }],
    });
    expect((await submit(root, declared)).code).toBe(0);
    const gateRuns = await gateLog(root);
    expect((await submit(root, declared)).code).toBe(1);
    expect(await gateLog(root)).toBe(gateRuns);
  }, 10_000);

  it('AC5 records actual fast gate failure and passing evidence with the declared deviation', async () => {
    for (const [exit, state] of [
      [1, 'blocked'],
      [0, 'validating'],
    ] as const) {
      const root = await fixture();
      await approve(root);
      const packet = await nextPacket(root);
      await writeFile(path.join(root, 'outside.txt'), 'deviation\n');
      await commit(root, 'feat(spec-009): add declared deviation', ['outside.txt']);
      const resultPath = await writeResult(root, packet, {
        status: 'READY',
        files: ['outside.txt'],
        gates: [{ name: 'gate:fast', status: 'pass' }],
        deviations: [{ path: 'outside.txt', reason: 'acceptance evidence fixture' }],
      });
      const submitted = await submit(root, resultPath, [], { GATE_EXIT: String(exit) });
      expect(submitted.code).toBe(exit === 0 ? 0 : 1);
      expect(await gateLog(root)).toContain('fast');
      const ledger = (await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(ledger.at(-1)).toMatchObject({
        to: state,
        gate: 'gate:fast',
        exit_code: exit,
        deviations: [{ path: 'outside.txt' }],
      });
      if (exit === 0) {
        const validator = await nextPacket(root);
        expect(validator).toMatchObject({
          role: 'validator',
          reads: expect.arrayContaining(['docs/specs/SPEC-009-workflow.md']),
        });
        expect(validator.reads).toHaveLength(1);
        expect(validator.writes).toEqual(['tests/acceptance/SPEC-009/**']);
      }
    }
  }, 10_000);

  async function acceptanceOnlyDelivery() {
    const root = await fixture();
    await approve(root);
    const implementer = await nextPacket(root);
    const ready = await writeResult(root, implementer, {
      status: 'READY',
      files: [],
      gates: [],
      deviations: [],
    });
    expect((await submit(root, ready)).code).toBe(0);
    const assignment = await nextPacket(root);
    await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
    await writeFile(
      path.join(root, 'tests/acceptance/SPEC-009/acceptance.test.ts'),
      'export {};\n',
    );
    await commit(root, 'test(spec-009): add acceptance evidence', [
      'tests/acceptance/SPEC-009/acceptance.test.ts',
    ]);
    return { root, assignment };
  }

  it('AC6 accepts acceptance-only descendant commits', async () => {
    const { root, assignment } = await acceptanceOnlyDelivery();
    const validation = await writeResult(root, assignment, {
      verdict: 'VALIDATED',
      criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
    });
    expect((await submit(root, validation, [], { GATE_EXIT: '1' })).code).toBe(1);
    expect(await gateLog(root)).toContain('full');
  }, 10_000);

  it('AC6 rejects mixed commits', async () => {
    const mixed = await fixture();
    await approve(mixed);
    const impl = await nextPacket(mixed);
    const implResult = await writeResult(mixed, impl, {
      status: 'READY',
      files: [],
      gates: [],
      deviations: [],
    });
    expect((await submit(mixed, implResult)).code).toBe(0);
    const validator = await nextPacket(mixed);
    await mkdir(path.join(mixed, 'tests/acceptance/SPEC-009'), { recursive: true });
    await writeFile(path.join(mixed, 'tests/acceptance/SPEC-009/evidence.test.ts'), 'export {};\n');
    await writeFile(path.join(mixed, 'outside.txt'), 'mixed\n');
    await commit(mixed, 'test(spec-009): mixed delivery', [
      'tests/acceptance/SPEC-009/evidence.test.ts',
      'outside.txt',
    ]);
    const mixedResult = await writeResult(mixed, validator, {
      verdict: 'VALIDATED',
      criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
    });
    expect((await submit(mixed, mixedResult)).code).toBe(1);
    expect(await gateLog(mixed)).toBe('fast\n');
  }, 10_000);

  it('AC6 records failed full gates', async () => {
    const { root, assignment } = await acceptanceOnlyDelivery();
    const validation = await writeResult(root, assignment, {
      verdict: 'VALIDATED',
      criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
    });
    expect((await submit(root, validation, [], { GATE_EXIT: '1' })).code).toBe(1);
    const events = (await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events.at(-1)).toMatchObject({
      to: 'blocked',
      gate: 'gate:full',
      exit_code: 1,
      round: 1,
    });
  }, 10_000);

  it.each([
    ['APPROVED', 'awaiting_merge', false],
    ['CHANGES_REQUESTED', 'implementing', false],
    ['APPROVED', 'reviewing', true],
  ] as const)(
    'AC7 routes %s and enforces the validated HEAD',
    async (verdict, state, stale) => {
      const root = await fixture();
      await approve(root);
      const implementer = await nextPacket(root);
      const ready = await writeResult(root, implementer, {
        status: 'READY',
        files: [],
        gates: [],
        deviations: [],
      });
      expect((await submit(root, ready)).code).toBe(0);
      const validator = await nextPacket(root);
      await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
      await writeFile(
        path.join(root, 'tests/acceptance/SPEC-009/acceptance.test.ts'),
        'export {};\n',
      );
      await commit(root, 'test(spec-009): add acceptance evidence', [
        'tests/acceptance/SPEC-009/acceptance.test.ts',
      ]);
      const testedSha = (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
      const validated = await writeResult(root, validator, {
        verdict: 'VALIDATED',
        criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
      });
      expect((await submit(root, validated)).code).toBe(0);
      const reviewer = await nextPacket(root);
      expect(reviewer).toMatchObject({ role: 'pr-reviewer', writes: [] });
      const review = await writeResult(root, reviewer, {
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
        expect((await submit(root, review)).code).toBe(1);
      } else {
        expect((await submit(root, review)).code).toBe(0);
        expect(JSON.parse((await cli(root, ['status', 'SPEC-009'])).stdout)).toMatchObject({
          state,
        });
        if (verdict === 'APPROVED') {
          const events = (await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8'))
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Record<string, unknown>);
          expect(events.at(-1)).toMatchObject({ to: 'awaiting_merge', sha: testedSha });
        }
      }
    },
    10_000,
  );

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
});
