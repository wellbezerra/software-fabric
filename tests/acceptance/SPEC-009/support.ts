import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { transition } from '../../../src/ledger/index.ts';

export const exec = promisify(execFile);
export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../');
const factory = path.join(repo, 'scripts/factory.ts');
const scratch: string[] = [];

export type CliOut = { code: number; stdout: string; stderr: string };
export type Packet = Record<string, unknown>;

export const READY = { status: 'READY', files: [], gates: [], deviations: [] };
export const VALIDATED = {
  verdict: 'VALIDATED',
  criteria: [{ id: 'AC1', status: 'pass', duration_ms: 1 }],
};
export const BAD_BINDINGS = [
  ['role', 'validator'],
  ['model', 'wrong-model'],
  ['spec', 'SPEC-010'],
  ['head_sha', '0'.repeat(40)],
] as const;

/** Removes every temporary repository created by this suite. Call from afterAll. */
export async function cleanup() {
  await Promise.all(scratch.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

export async function fixture(armed = true) {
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

export async function cli(root: string, args: string[], env?: NodeJS.ProcessEnv): Promise<CliOut> {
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

export function newSpec(root: string, id: string, slug: string, issue: number) {
  const title = slug.charAt(0).toUpperCase() + slug.slice(1);
  return cli(root, ['new', id, slug, '--title', title, '--milestone', 'M2', '--issue', `${issue}`]);
}

export async function createDraft(root: string) {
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

export async function approve(root: string) {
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

export async function nextPacket(root: string, rail = 'openai'): Promise<Packet> {
  const out = await cli(root, ['next', 'SPEC-009', '--rail', rail]);
  if (out.code !== 0) throw new Error(`factory next failed: ${out.stderr}`);
  return JSON.parse(out.stdout) as Packet;
}

export async function writeResult(root: string, packet: Packet, extra: Record<string, unknown>) {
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

export async function commit(root: string, message: string, files: string[]) {
  await exec('git', ['add', ...files], { cwd: root });
  await exec('git', ['commit', '-qm', message], { cwd: root });
}

export function submit(
  root: string,
  opts: string[] = [],
  env?: NodeJS.ProcessEnv,
): Promise<CliOut> {
  return cli(root, ['submit', 'SPEC-009', ...opts], env);
}

export function gateLog(root: string): Promise<string> {
  return readFile(path.join(root, '.factory/gates.log'), 'utf8').catch(() => '');
}

export async function ledgerEvents(root: string): Promise<Packet[]> {
  const text = await readFile(path.join(root, 'docs/ledger/SPEC-009.jsonl'), 'utf8');
  return text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Packet);
}

/** An approved fixture whose implementer has submitted READY, and the validator's packet. */
export async function readyFixture() {
  const root = await fixture();
  await approve(root);
  const implementer = await nextPacket(root);
  await writeResult(root, implementer, READY);
  const readyCode = (await submit(root)).code;
  return { root, readyCode, validator: await nextPacket(root) };
}

/** Writes and commits the acceptance-only evidence file the validator produces. */
export async function acceptanceEvidence(root: string) {
  await mkdir(path.join(root, 'tests/acceptance/SPEC-009'), { recursive: true });
  await writeFile(path.join(root, 'tests/acceptance/SPEC-009/acceptance.test.ts'), 'export {};\n');
  await commit(root, 'test(spec-009): add acceptance evidence', [
    'tests/acceptance/SPEC-009/acceptance.test.ts',
  ]);
}
