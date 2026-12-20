import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { driveCommand } from '../../../src/drive/index.ts';
import type { DeliveryTransport, PullRequest } from '../../../src/github/index.ts';
import { transition, verifyHistory } from '../../../src/ledger/index.ts';
import type { Launcher, LaunchOutcome, LaunchSpec } from '../../../src/run/types.ts';
import { loadPacket, type Packet, packetPath } from '../../../src/workflow/assignment.ts';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const schemas = loadSchemas(join(root, 'schemas'));
export const spec = 'SPEC-009';
export const issue = 12;
export const branch = 'spec/009-workflow-cli';
export const mergedSha = 'b'.repeat(40);

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

export function commitAll(dir: string, message = 'work') {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=F', '-c', 'user.email=f@example.test', 'commit', '-qm', message);
}

export interface Fixture {
  cwd: string;
  /** The spec checkout of drive. */
  tree: string;
  ledger(): string;
  /** Writes the draft event, and the approved event unless `draftOnly`. */
  approve(draftOnly?: boolean): void;
  cleanup(): void;
}

export function makeFixture(): Fixture {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-drive-'));
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  for (const file of [
    'docs/specs/TEMPLATE.md',
    'docs/specs/SPEC-009-workflow-cli.md',
    'models.yaml',
  ])
    writeFileSync(join(cwd, file), readFileSync(join(root, file)));
  cpSync(join(root, 'skills'), join(cwd, 'skills'), { recursive: true });
  writeFileSync(
    join(cwd, 'factory.yaml'),
    'armed: true\ngithub:\n  owner: acme\n  repo: widgets\n  appId: 42\n',
  );
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { 'gate:fast': 'true', 'gate:full': 'true' } }),
  );
  git(cwd, 'init', '-q', '-b', 'fixture');
  git(cwd, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  commitAll(cwd, 'fixture');
  return {
    cwd,
    tree: join(cwd, '.factory/worktrees', spec),
    ledger: () => readFileSync(join(cwd, 'docs/ledger', `${spec}.jsonl`), 'utf8'),
    approve(draftOnly = false) {
      transition(cwd, { spec, issue, prev: null, to: 'draft' });
      if (draftOnly) return;
      const { tip } = verifyHistory(cwd, spec);
      transition(cwd, { spec, issue, prev: tip, to: 'approved', internal: true });
    },
    cleanup: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

const claudeOutput = (cost: number) =>
  JSON.stringify({
    type: 'result',
    is_error: false,
    session_id: 'session-1',
    total_cost_usd: cost,
    usage: { input_tokens: 10, output_tokens: 5 },
  });
const codexOutput = [
  JSON.stringify({ type: 'thread.started', thread_id: 'thread-1' }),
  JSON.stringify({
    type: 'turn.completed',
    usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 },
  }),
].join('\n');

export const rejected: Behaviour = (call, packet) => ({
  ...base(call.cwd, packet, call.command),
  verdict: 'REJECTED',
  criteria: [
    {
      id: 'AC1',
      status: 'fail',
      duration_ms: 1,
      evidence: { command: 'x', exit_code: 1, output: 'x' },
    },
  ],
});

export type Behaviour = (call: LaunchSpec, packet: Packet) => Record<string, unknown> | null;

const base = (cwd: string, packet: Packet, tool: string) => ({
  schema: 'result.v1',
  spec,
  role: packet.role,
  model: packet.model,
  tool,
  head_sha: git(cwd, 'rev-parse', 'HEAD'),
  started_at: '2026-12-18T10:00:00Z',
  duration_ms: 1,
});

const defaults: Record<string, Behaviour> = {
  implementer: (call, packet) => ({
    ...base(call.cwd, packet, call.command),
    status: 'READY',
    files: [],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  }),
  validator: (call, packet) => {
    const dir = join(call.cwd, 'tests/acceptance', spec);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `round-${git(call.cwd, 'rev-parse', 'HEAD')}.txt`), 'x\n');
    commitAll(call.cwd, 'acceptance');
    return {
      ...base(call.cwd, packet, call.command),
      verdict: 'VALIDATED',
      criteria: Array.from({ length: 8 }, (_, i) => ({
        id: `AC${i + 1}`,
        status: 'pass',
        duration_ms: 1,
      })),
    };
  },
  'pr-reviewer': (call, packet) => ({
    ...base(call.cwd, packet, call.command),
    verdict: 'APPROVED',
    findings: [],
    pr: 7,
  }),
};

/** A launcher that plays the assigned role: it writes the result the role would hand in. */
export function fakeLauncher(behaviours: Partial<Record<string, Behaviour>> = {}, cost = 0.01) {
  const calls: (LaunchSpec & { role: string })[] = [];
  const launcher: Launcher = async (call) => {
    const { tip } = verifyHistory(call.cwd, spec);
    if (!tip) throw new Error('no ledger tip');
    const packet = loadPacket(schemas, packetPath(call.cwd, spec, tip));
    calls.push({ ...call, role: packet.role });
    const behave = behaviours[packet.role] ?? defaults[packet.role];
    const result = behave?.(call, packet) ?? null;
    if (result) {
      mkdirSync(join(call.cwd, packet.result_path, '..'), { recursive: true });
      writeFileSync(join(call.cwd, packet.result_path), JSON.stringify(result));
    }
    const outcome: LaunchOutcome = {
      exitCode: 0,
      stdout: call.command === 'codex' ? codexOutput : claudeOutput(cost),
      stderr: '',
      timedOut: false,
    };
    return outcome;
  };
  return { calls, launcher };
}

/** A GitHub transport that never leaves the process; `head` is read when the PR is looked up. */
export function fakeTransport(head: () => string, pr = 7) {
  const open = (): PullRequest => ({
    number: pr,
    headRepository: 'acme/widgets',
    baseRepository: 'acme/widgets',
    headRef: branch,
    baseRef: 'develop',
    headSha: head(),
    body: `Closes #${issue}`,
    state: 'open',
    merged: false,
    mergeSha: null,
  });
  let merged = false;
  const current = (): PullRequest =>
    merged ? { ...open(), state: 'closed', merged: true, mergeSha: mergedSha } : open();
  return {
    verifyIdentity: vi.fn(async () => {}),
    branchHead: vi.fn(async () => head()),
    push: vi.fn(async () => {}),
    findPullRequests: vi.fn(async () => (merged ? [] : [current()])),
    createPullRequest: vi.fn(async () => current()),
    pullRequest: vi.fn(async () => current()),
    requiredChecks: vi.fn(async () =>
      ['gate', 'commits'].map((name) => ({
        name,
        trusted: true,
        headSha: head(),
        conclusion: 'success',
      })),
    ),
    postMergeGate: vi.fn(async () => {}),
    merge: vi.fn(async () => {
      merged = true;
    }),
    verifyMerge: vi.fn(async () => true),
  } satisfies DeliveryTransport;
}

/** Runs `driveCommand` on a fixture checkout and collects the printed lines and stderr. */
export async function runDrive(
  cwd: string,
  args: string[],
  extra: Partial<NonNullable<Parameters<typeof driveCommand>[3]>> = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const outcome = await driveCommand(cwd, schemas, [spec, ...args], {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: { PATH: process.env.PATH },
    sync: async () => 0,
    ...extra,
  });
  return {
    ...outcome,
    lines: out
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>),
    stderr: err.join('\n'),
  };
}
