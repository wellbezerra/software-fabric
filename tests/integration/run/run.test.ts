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
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import { createLauncher } from '../../../src/run/launcher.ts';
import type { Launcher, LaunchOutcome, LaunchSpec } from '../../../src/run/types.ts';
import { workflow } from '../../../src/workflow/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemas = loadSchemas(join(root, 'schemas'));
const spec = 'SPEC-009';
const issue = 12;
const ingest = 'launcher-supplied-value-123';
const endpoint = 'https://lw.example.test/api/otel';
let cwd: string;
let keyFile: string;

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}
function commit(path: string) {
  git(cwd, 'add', '--', path);
  git(
    cwd,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=f@example.test',
    'commit',
    '-qm',
    'fixture',
  );
}
function ledgerBytes(): string {
  return readFileSync(join(cwd, 'docs/ledger', `${spec}.jsonl`), 'utf8');
}
function approveAndNext() {
  transition(cwd, { spec, issue, prev: null, to: 'draft' });
  const { tip } = verifyHistory(cwd, spec);
  transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
  return workflow(cwd, schemas, 'next', [spec]).data as {
    role: string;
    model: string;
    base_sha: string;
    result_path: string;
  };
}
const okOutput = JSON.stringify({
  type: 'result',
  is_error: false,
  session_id: 'session-1',
  total_cost_usd: 0.42,
  usage: { input_tokens: 100, output_tokens: 50 },
});
function validResult(packet: { model: string; role: string }) {
  return JSON.stringify({
    schema: 'result.v1',
    spec,
    role: packet.role,
    model: packet.model,
    tool: 'claude',
    head_sha: git(cwd, 'rev-parse', 'HEAD'),
    started_at: '2026-12-18T10:00:00Z',
    duration_ms: 1,
    status: 'READY',
    files: [],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  });
}
function fake(
  packet: { model: string; role: string; result_path: string },
  opts: { result?: string | null; outcome?: Partial<LaunchOutcome> } = {},
) {
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (call) => {
    calls.push(call);
    const result = opts.result === undefined ? validResult(packet) : opts.result;
    if (result !== null) {
      mkdirSync(join(cwd, packet.result_path, '..'), { recursive: true });
      writeFileSync(join(cwd, packet.result_path), result);
    }
    return { exitCode: 0, stdout: okOutput, stderr: '', timedOut: false, ...opts.outcome };
  };
  return { calls, launcher };
}
const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH, ...extra });
const args = (role = 'implementer', id = spec) => [role, id, '--tool', 'claude'];

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'factory-run-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ])
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  cpSync(join(root, 'skills'), join(cwd, 'skills'), { recursive: true });
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  git(cwd, 'init', '-q', '-b', 'fixture');
  commit('.');
  keyFile = join(cwd, 'outside-key');
  writeFileSync(keyFile, `${ingest}\n`);
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

it('AC1 starts exactly one session with the packet model and refuses bad assignments', async () => {
  const packet = approveAndNext();
  const { calls, launcher } = fake(packet);
  const out = await runCommand(cwd, schemas, args(), { launcher, env: env() });
  expect(out.exitCode).toBe(0);
  expect(calls).toHaveLength(1);
  const call = calls[0] as LaunchSpec;
  expect(call.args[call.args.indexOf('--model') + 1]).toBe(packet.model);

  const before = ledgerBytes();
  const refuse = async (a: string[]) => {
    const n = calls.length;
    await expect(runCommand(cwd, schemas, a, { launcher, env: env() })).rejects.toMatchObject({
      exitCode: 1,
    });
    expect(calls).toHaveLength(n);
  };
  await refuse(args('validator'));
  const specFile = join(cwd, 'docs/specs/SPEC-009-workflow-cli.md');
  const bytes = readFileSync(specFile);
  writeFileSync(specFile, `${bytes.toString()}\nchanged\n`);
  await refuse(args());
  writeFileSync(specFile, bytes);
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: false\n');
  await refuse(args());
  writeFileSync(join(cwd, 'factory.yaml'), 'armed: true\n');
  rmSync(join(cwd, '.factory/packets'), { recursive: true });
  await refuse(args());
  expect(ledgerBytes()).toBe(before);
});

it('AC2 creates, reuses and guards the worktree without touching the main checkout', async () => {
  const packet = approveAndNext();
  const { launcher, calls } = fake(packet);
  const mainHead = git(cwd, 'rev-parse', 'HEAD');
  const status = git(cwd, 'status', '--porcelain');
  await runCommand(cwd, schemas, args(), { launcher, env: env() });
  const tree = join(cwd, '.factory/worktrees', spec);
  expect((calls[0] as LaunchSpec).cwd).toBe(tree);
  expect(git(tree, 'rev-parse', 'HEAD')).toBe(packet.base_sha);
  await runCommand(cwd, schemas, args(), { launcher, env: env() });
  expect(calls).toHaveLength(2);

  writeFileSync(join(tree, 'extra.txt'), 'x');
  git(tree, 'add', 'extra.txt');
  git(tree, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qm', 'later');
  await runCommand(cwd, schemas, args(), { launcher, env: env() });
  expect(calls).toHaveLength(3);

  git(tree, 'checkout', '-q', '--detach', git(tree, 'rev-parse', 'HEAD~1'));
  git(tree, 'checkout', '-q', '--orphan', 'unrelated');
  writeFileSync(join(tree, 'dirty.txt'), 'x');
  await expect(runCommand(cwd, schemas, args(), { launcher, env: env() })).rejects.toThrow(/dirty/);
  expect(calls).toHaveLength(3);
  expect(git(cwd, 'rev-parse', 'HEAD')).toBe(mainHead);
  expect(git(cwd, 'status', '--porcelain')).toBe(status);
});

it('AC4 passes telemetry to the child and never the key', async () => {
  const packet = approveAndNext();
  const { launcher, calls } = fake(packet);
  const out = await runCommand(cwd, schemas, args(), {
    launcher,
    env: env({ LANGWATCH_OTEL_ENDPOINT: endpoint, LANGWATCH_INGEST_KEY_FILE: keyFile }),
  });
  const call = calls[0] as LaunchSpec;
  expect(call.env).toMatchObject({
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
    OTEL_RESOURCE_ATTRIBUTES: `factory.spec=${spec},factory.role=implementer,factory.tool=claude,factory.model=${packet.model},factory.skill_version=1.2.0`,
  });
  const settingsFile = call.args[call.args.indexOf('--settings') + 1] as string;
  const settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as { otelHeadersHelper: string };
  expect(settings.otelHeadersHelper).toContain('otel-headers.ts');

  const helper = (endpointVar: string | undefined) =>
    spawnSync(process.execPath, [join(root, 'scripts/otel-headers.ts')], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        LANGWATCH_OTEL_ENDPOINT: endpoint,
        LANGWATCH_INGEST_KEY_FILE: keyFile,
        ...(endpointVar ? { OTEL_EXPORTER_OTLP_ENDPOINT: endpointVar } : {}),
      },
    });
  expect(JSON.parse(helper(endpoint).stdout)).toEqual({ Authorization: `Bearer ${ingest}` });
  expect(helper('https://other.example.test').stdout.trim()).toBe('{}');
  expect(helper(undefined).stdout.trim()).toBe('{}');

  const everything = [
    JSON.stringify(call.args),
    JSON.stringify(call.env),
    JSON.stringify(out),
    ...readdirSync(join(cwd, '.factory/runs', spec)).map((f) =>
      readFileSync(join(cwd, '.factory/runs', spec, f), 'utf8'),
    ),
  ].join('\n');
  expect(everything).not.toContain(ingest);
});

it('AC5 gives the child no telemetry variables when the endpoint is unset or blank', async () => {
  const packet = approveAndNext();
  for (const value of [undefined, '   ']) {
    const { launcher, calls } = fake(packet);
    const out = await runCommand(cwd, schemas, args(), {
      launcher,
      env: env({
        OTEL_TRACES_EXPORTER: 'otlp',
        ...(value === undefined ? {} : { LANGWATCH_OTEL_ENDPOINT: value }),
      }),
    });
    expect(out.exitCode).toBe(0);
    const names = Object.keys((calls[0] as LaunchSpec).env);
    expect(names.filter((n) => /OTEL|TELEMETRY|LANGWATCH/.test(n))).toEqual([]);
    const settingsFile = (calls[0] as LaunchSpec).args.at(-1) as string;
    expect(readFileSync(settingsFile, 'utf8')).not.toContain('otelHeadersHelper');
  }
});

it('AC6 writes one record and exits 0 only for a valid result', async () => {
  const packet = approveAndNext();
  const recordFile = () => {
    const files = readdirSync(join(cwd, '.factory/runs', spec)).filter((f) =>
      /-implementer\.json$/.test(f),
    );
    expect(files).toHaveLength(1);
    const file = join(cwd, '.factory/runs', spec, files[0] as string);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    rmSync(file);
    return record;
  };
  const valid = await runCommand(cwd, schemas, args(), { ...fake(packet), env: env() });
  expect(valid.exitCode).toBe(0);
  expect(recordFile()).toMatchObject({
    spec,
    role: 'implementer',
    tool: 'claude',
    model: packet.model,
    session_id: 'session-1',
    input_tokens: 100,
    output_tokens: 50,
    cost_usd: 0.42,
    exit_status: 0,
    result_exists: true,
    result_valid: true,
    outcome: 'ok',
  });
  const invalid = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: '{"schema":"result.v1"}' }),
    env: env(),
  });
  expect(invalid.exitCode).toBe(1);
  expect(recordFile()).toMatchObject({ result_exists: true, result_valid: false });
  expect(existsSync(join(cwd, packet.result_path))).toBe(false);
  const missing = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: null }),
    env: env(),
  });
  expect(missing.exitCode).toBe(1);
  expect(recordFile()).toMatchObject({ result_exists: false, result_valid: false });
});

it('AC7 records failures with a specific diagnostic and leaves the ledger alone', async () => {
  const packet = approveAndNext();
  const before = ledgerBytes();
  const cases: [Partial<LaunchOutcome>, string][] = [
    [{ exitCode: null, stdout: '', spawnError: 'ENOENT' }, 'claude binary not found'],
    [{ exitCode: 3 }, 'exited with status 3'],
    [{ stdout: 'not json' }, 'unparsable claude output'],
    [{ exitCode: null, timedOut: true }, 'exceeded 2 minutes'],
  ];
  for (const [outcome, text] of cases) {
    const out = await runCommand(cwd, schemas, [...args(), '--timeout-minutes', '2'], {
      ...fake(packet, { outcome }),
      env: env(),
    });
    expect(out.exitCode).toBe(1);
    expect(out.diagnostic).toContain(text);
    expect(out.data).toMatchObject({ outcome: 'failed', failure: expect.stringContaining(text) });
    const dir = join(cwd, '.factory/runs', spec);
    const name = readdirSync(dir).find(
      (f) =>
        f.startsWith(`${out.data.tip}-`) &&
        f.endsWith('-implementer.json') &&
        !f.endsWith('.settings.json'),
    );
    const file = join(dir, String(name));
    expect(JSON.parse(readFileSync(file, 'utf8')).failure).toContain(text);
    rmSync(file);
    expect(ledgerBytes()).toBe(before);
  }
});

it('AC7 runs the real launcher against a missing binary and a stuck process', async () => {
  const packet = approveAndNext();
  const missing = createLauncher();
  const out = await runCommand(cwd, schemas, args(), {
    launcher: (call) => missing({ ...call, command: join(cwd, 'no-such-binary') }),
    env: env(),
  });
  expect(out.data.failure).toBe('claude binary not found');
  const stuck = createLauncher(['-e', 'setInterval(()=>{},1000)', '--']);
  const timed = await runCommand(cwd, schemas, [...args(), '--timeout-minutes', '1'], {
    launcher: (call) => stuck({ ...call, command: process.execPath, timeoutMs: 300 }),
    env: env(),
  });
  expect(timed.data.failure).toContain('exceeded 1 minutes');
  expect(packet.role).toBe('implementer');
});

it('AC8 exits 2 and names the problem for bad usage', () => {
  const run = (...a: string[]) =>
    spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), 'run', ...a], {
      cwd,
      encoding: 'utf8',
    });
  const cases: [string[], string][] = [
    [['wizard', spec, '--tool', 'claude'], 'unknown role'],
    [['implementer', 'SPEC-9', '--tool', 'claude'], 'SPEC-NNN'],
    [['implementer', spec], 'missing --tool'],
    [['implementer', spec, '--tool', 'other'], 'unsupported tool'],
  ];
  for (const [a, text] of cases) {
    const result = run(...a);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(text);
  }
  expect(existsSync(join(cwd, '.factory'))).toBe(false);
});

it('AC8 bounds --timeout-minutes to 1..1440 and quotes the helper command', async () => {
  const packet = approveAndNext();
  for (const bad of ['0', '1441', '1.5', '-1', 'abc', '99999999']) {
    const { launcher, calls } = fake(packet);
    await expect(
      runCommand(cwd, schemas, [...args(), '--timeout-minutes', bad], { launcher, env: env() }),
    ).rejects.toMatchObject({ exitCode: 2, message: expect.stringContaining('1 to 1440') });
    expect(calls).toHaveLength(0);
  }
  for (const [good, ms] of [
    ['1', 60_000],
    ['1440', 86_400_000],
  ] as const) {
    const { launcher, calls } = fake(packet);
    await runCommand(cwd, schemas, [...args(), '--timeout-minutes', good], {
      launcher,
      env: env(),
    });
    expect((calls[0] as LaunchSpec).timeoutMs).toBe(ms);
  }
  const { launcher, calls } = fake(packet);
  await runCommand(cwd, schemas, args(), {
    launcher,
    env: env({ LANGWATCH_OTEL_ENDPOINT: endpoint }),
  });
  const file = (calls[0] as LaunchSpec).args.at(-1) as string;
  expect(JSON.parse(readFileSync(file, 'utf8')).otelHeadersHelper).toMatch(/^'.*' '.*'$/);
});

it('fails and quarantines a result that mismatches the packet, naming the problem', async () => {
  const packet = approveAndNext();
  const stale = JSON.parse(validResult(packet));
  stale.head_sha = 'a'.repeat(40);
  const out = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: JSON.stringify(stale) }),
    env: env(),
  });
  expect(out.exitCode).toBe(1);
  expect(out.diagnostic).toContain('head_sha');
  expect(existsSync(join(cwd, packet.result_path))).toBe(false);
  expect(readdirSync(join(cwd, '.factory/quarantine', spec))).toHaveLength(1);
});

it('includes the schema errors when the result is not result.v1', async () => {
  const packet = approveAndNext();
  const out = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { result: '{"schema":"result.v1"}' }),
    env: env(),
  });
  expect(out.exitCode).toBe(1);
  expect(out.diagnostic).toContain('does not validate against result.v1');
  expect(out.diagnostic).toContain('required');
  expect(readdirSync(join(cwd, '.factory/quarantine', spec))).toHaveLength(1);
});

it('quarantines an invalid result when the launcher throws', async () => {
  const packet = approveAndNext();
  const launcher: Launcher = async () => {
    mkdirSync(join(cwd, packet.result_path, '..'), { recursive: true });
    writeFileSync(join(cwd, packet.result_path), '{"schema":"result.v1"}');
    throw new Error('launcher crashed');
  };
  await expect(runCommand(cwd, schemas, args(), { launcher, env: env() })).rejects.toThrow(
    /launcher crashed.*does not validate/,
  );
  expect(existsSync(join(cwd, packet.result_path))).toBe(false);
  expect(readdirSync(join(cwd, '.factory/quarantine', spec))).toHaveLength(1);
});

it('notes the quarantine when the launcher throws a non-Error value', async () => {
  const packet = approveAndNext();
  const launcher: Launcher = async () => {
    mkdirSync(join(cwd, packet.result_path, '..'), { recursive: true });
    writeFileSync(join(cwd, packet.result_path), '{"schema":"result.v1"}');
    throw 'launcher crashed as a string';
  };
  await expect(runCommand(cwd, schemas, args(), { launcher, env: env() })).rejects.toThrow(
    /launcher crashed as a string.*does not validate.*quarantined/,
  );
  expect(existsSync(join(cwd, packet.result_path))).toBe(false);
  expect(readdirSync(join(cwd, '.factory/quarantine', spec))).toHaveLength(1);
});

it('refuses --pr misuse with exit 2 and starts no session', async () => {
  const { calls, launcher } = fake(approveAndNext());
  const bad = [
    ['implementer', spec, '--tool', 'claude', '--pr', '7'],
    ['validator', spec, '--tool', 'claude', '--pr', '7'],
    ['pr-reviewer', spec, '--tool', 'claude', '--pr', '0'],
    ['pr-reviewer', spec, '--tool', 'claude', '--pr', 'abc'],
  ];
  for (const a of bad)
    await expect(runCommand(cwd, schemas, a, { launcher, env: env() })).rejects.toMatchObject({
      exitCode: 2,
    });
  expect(calls).toHaveLength(0);
});

it('keeps a redacted stderr tail only in the record of a failed launch', async () => {
  const packet = approveAndNext();
  const dummy = 'launcher-supplied-value-123';
  const noisy = `${'x'.repeat(5000)}\nquota exceeded ${dummy} ghp_${'a1'.repeat(12)}\n`;
  const failed = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { outcome: { exitCode: 1, stderr: noisy } }),
    env: env({ MY_SECRET: dummy }),
  });
  const tail = (failed.data as { stderr_tail?: string }).stderr_tail ?? '';
  expect(tail.length).toBeLessThanOrEqual(4000);
  expect(tail.startsWith('xxxx')).toBe(true);
  expect(tail).toContain('quota exceeded [redacted] [redacted]');
  expect(tail).not.toContain(dummy);
  const empty = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { outcome: { exitCode: 1 } }),
    env: env(),
  });
  expect(empty.data).not.toHaveProperty('stderr_tail');
  const ok = await runCommand(cwd, schemas, args(), {
    ...fake(packet, { outcome: { stderr: 'warning only' } }),
    env: env(),
  });
  expect(ok.exitCode).toBe(0);
  expect(ok.data).not.toHaveProperty('stderr_tail');
});
