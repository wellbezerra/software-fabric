import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Launcher, LaunchOutcome, LaunchSpec } from '../../../src/run/types.ts';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export const spec = 'SPEC-009';
export const issue = 12;

export interface Front {
  kind?: string;
  risk?: string;
  budget?: string;
}

export interface Fixture {
  cwd: string;
  keyFile: string;
  privateKey: KeyObject;
  cli(args: string[], input?: string, env?: Record<string, string>): ReturnType<typeof spawnSync>;
  ledger(): string;
  /** Writes a ledger chain; `from`, `prev` and the common fields are filled in. */
  chain(events: Record<string, unknown>[]): void;
  /** Signs the exact payload bytes the way the owner signer does. */
  token(payload: string, key?: KeyObject): string;
  runs(files: Record<string, string>): void;
  head(): string;
  cleanup(): void;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

export function makeFixture(front: Front = {}, config = 'armed: true\n'): Fixture {
  const temp = mkdtempSync(join(tmpdir(), 'factory-budget-'));
  const cwd = join(temp, 'checkout');
  mkdirSync(join(cwd, 'docs/specs'), { recursive: true });
  let text = readFileSync(join(root, 'docs/specs/SPEC-009-workflow-cli.md'), 'utf8');
  for (const [name, value] of Object.entries(front))
    text = text.replace(new RegExp(`^${name}: .*$`, 'm'), `${name}: ${value}`);
  writeFileSync(join(cwd, 'docs/specs/SPEC-009-workflow-cli.md'), text);
  writeFileSync(
    join(cwd, 'docs/specs/TEMPLATE.md'),
    readFileSync(join(root, 'docs/specs/TEMPLATE.md')),
  );
  writeFileSync(join(cwd, 'models.yaml'), readFileSync(join(root, 'models.yaml')));
  cpSync(join(root, 'skills'), join(cwd, 'skills'), { recursive: true });
  writeFileSync(join(cwd, 'factory.yaml'), config);
  writeFileSync(join(cwd, '.gitignore'), '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n');
  git(cwd, 'init', '-q', '-b', 'fixture');
  git(cwd, 'add', '.');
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
  const pair = generateKeyPairSync('ed25519');
  const keyFile = join(temp, 'owner.pem');
  writeFileSync(keyFile, pair.publicKey.export({ type: 'spki', format: 'pem' }));
  const ledgerFile = join(cwd, 'docs/ledger', `${spec}.jsonl`);
  const criteria = [...text.matchAll(/^### AC(\d+)/gm)].map((m) => `AC${m[1]}`);
  return {
    cwd,
    keyFile,
    privateKey: pair.privateKey,
    cli: (args, input, env = {}) =>
      spawnSync(process.execPath, [join(root, 'scripts/factory.ts'), ...args], {
        cwd,
        input,
        encoding: 'utf8',
        env: { ...process.env, FACTORY_OWNER_PUBLIC_KEY: keyFile, ...env },
      }),
    ledger: () => readFileSync(ledgerFile, 'utf8'),
    head: () => git(cwd, 'rev-parse', 'HEAD'),
    chain(events) {
      const sha = git(cwd, 'rev-parse', 'HEAD');
      const digest = createHash('sha256')
        .update(readFileSync(join(cwd, 'docs/specs/SPEC-009-workflow-cli.md')))
        .digest('hex');
      let prev: string | null = null;
      let from: unknown = null;
      const lines: string[] = [];
      for (const extra of events) {
        const event: Record<string, unknown> = {
          schema: 'ledger-event.v1',
          ts: '2026-12-18T10:00:00Z',
          spec,
          issue,
          from,
          role: 'planner',
          model: 'factory',
          tool: 'factory',
          verdict: null,
          notes: null,
          prev,
          ...extra,
        };
        if (event.to === 'approved') event.scope_sha256 = digest;
        if (event.sha === 'HEAD') event.sha = sha;
        if (event.criteria === 'all')
          event.criteria = criteria.map((id) => ({ id, status: 'pass' }));
        const line = JSON.stringify(event);
        lines.push(line);
        prev = createHash('sha256').update(line).digest('hex');
        from = event.to;
      }
      mkdirSync(join(cwd, 'docs/ledger'), { recursive: true });
      writeFileSync(ledgerFile, `${lines.join('\n')}\n`);
    },
    token(payload, key = pair.privateKey) {
      const signature = sign(null, Buffer.from(payload), key).toString('base64url');
      return `${Buffer.from(payload).toString('base64url')}.${signature}\n`;
    },
    runs(files) {
      const dir = join(cwd, '.factory/runs', spec);
      mkdirSync(dir, { recursive: true });
      for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    },
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}

/** Events that bring a spec to the given state with consistent evidence. */
export function historyTo(state: 'implementing' | 'validating' | 'reviewing') {
  const events: Record<string, unknown>[] = [
    { to: 'draft' },
    { to: 'approved' },
    { to: 'implementing', role: 'implementer', model: 'claude-sonnet-5-5' },
  ];
  if (state === 'implementing') return events;
  events.push({
    to: 'validating',
    role: 'implementer',
    model: 'claude-sonnet-5-5',
    verdict: 'READY',
    gate: 'gate:fast',
    exit_code: 0,
    sha: 'HEAD',
    round: 1,
    deviations: [],
  });
  if (state === 'validating') return events;
  events.push({
    to: 'reviewing',
    role: 'validator',
    model: 'claude-haiku-5-5',
    verdict: 'VALIDATED',
    gate: 'gate:full',
    exit_code: 0,
    sha: 'HEAD',
    round: 1,
    criteria: 'all',
  });
  return events;
}

export function runOutput(cost: number | undefined): string {
  return JSON.stringify({
    type: 'result',
    is_error: false,
    session_id: 'session-1',
    ...(cost === undefined ? {} : { total_cost_usd: cost }),
    usage: { input_tokens: 100, output_tokens: 50 },
  });
}

export function recorder(cost: number | undefined) {
  const calls: LaunchSpec[] = [];
  const launcher: Launcher = async (call): Promise<LaunchOutcome> => {
    calls.push(call);
    return { exitCode: 0, stdout: runOutput(cost), stderr: '', timedOut: false };
  };
  return { calls, launcher };
}

export function record(cost: unknown): string {
  return JSON.stringify({ schema: 'run-record.v1', spec, role: 'implementer', cost_usd: cost });
}
