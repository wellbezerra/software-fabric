import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { verifyHistory } from '../../../src/ledger/index.ts';
import type { Launcher, LaunchOutcome } from '../../../src/run/types.ts';
import {
  type Behaviour,
  commitAll,
  type Fixture,
  fakeLauncher,
  fakeTransport,
  git,
  makeFixture,
  runDrive,
  spec,
} from './fixture.ts';

let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

const head = () => git(fx.tree, 'rev-parse', 'HEAD');
const drive = (args: string[], extra: Parameters<typeof runDrive>[2] = {}) =>
  runDrive(fx.cwd, args, extra);
const states = () => verifyHistory(fx.tree, spec).events.map((event) => event.to);
const mainStatus = () => git(fx.cwd, 'status', '--porcelain');

const tamper = (act: (cwd: string) => void, outcome: Partial<LaunchOutcome> = {}): Launcher => {
  const inner = fakeLauncher();
  return async (call) => {
    const done = await inner.launcher(call);
    act(call.cwd);
    return { ...done, ...outcome };
  };
};
const only = (dir: string, suffix = '') => {
  const name = readdirSync(dir).find((file) => file.endsWith(suffix));
  return join(dir, name ?? '');
};

it('fails a session that rewrites the run records of the spec checkout', async () => {
  fx.approve();
  const launcher = tamper((cwd) =>
    writeFileSync(only(join(cwd, '.factory/runs', spec), '.settings.json'), '{}\n'),
  );
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('changes outside the packet writes');
  expect(result.stderr).toContain('.factory/runs/SPEC-009/');
  expect(states().at(-1)).toBe('implementing');
});

it('fails a session that edits its packet or another result', async () => {
  fx.approve();
  const launcher = tamper((cwd) => {
    const file = only(join(cwd, '.factory/packets', spec), '.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('implementer', 'validator'));
    writeFileSync(join(cwd, '.factory/results', spec, 'other.json'), '{}\n');
  });
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('.factory/packets/SPEC-009/');
  expect(result.stderr).toContain('.factory/results/SPEC-009/other.json');
});

it.each([
  ['a non-zero exit', { exitCode: 1 }],
  ['a timeout', { exitCode: null, timedOut: true }],
])('restores the ledger bytes after a ledger append and %s', async (_name, outcome) => {
  fx.approve();
  const file = join(fx.tree, 'docs/ledger', `${spec}.jsonl`);
  let original = '';
  const launcher = tamper((cwd) => {
    original = readFileSync(file, 'utf8');
    writeFileSync(join(cwd, 'docs/ledger', `${spec}.jsonl`), `${original}{}\n`);
  }, outcome);
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(`docs/ledger/${spec}.jsonl`);
  expect(readFileSync(file, 'utf8')).toBe(original);
  expect(verifyHistory(fx.tree, spec).events).toHaveLength(3);
});

it('refuses to submit a saved result from a dirty spec checkout', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    throw new Error('interrupted');
  };
  await drive([], { launcher: crashing });
  writeFileSync(join(fx.tree, 'stray.txt'), 'x\n');
  const { calls, launcher } = fakeLauncher();
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('uncommitted or untracked');
  expect(calls).toHaveLength(0);
  expect(states().at(-1)).toBe('implementing');
});

it('restores the ledger when the launcher rejects after tampering', async () => {
  fx.approve();
  const file = join(fx.tree, 'docs/ledger', `${spec}.jsonl`);
  let original = '';
  const launcher: Launcher = async (call) => {
    original = readFileSync(file, 'utf8');
    writeFileSync(join(call.cwd, 'docs/ledger', `${spec}.jsonl`), `${original}{}\n`);
    throw new Error('launcher crashed');
  };
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('launcher crashed');
  expect(readFileSync(file, 'utf8')).toBe(original);
});

const record = (dir: string) => join(dir, '.factory/runs', spec, 'planted-implementer.json');

it.each([
  [
    'a planted run record',
    (cwd: string) => writeFileSync(record(cwd), '{"outcome":"ok","failure":null}\n'),
  ],
  ['a factory file', (cwd: string) => writeFileSync(join(cwd, '.factory/stray.txt'), 'x\n')],
  ['an ignored file', (cwd: string) => writeFileSync(join(cwd, 'ignored.log'), 'x\n')],
])('quarantines the result of a run that tampered with %s', async (_name, plant) => {
  fx.approve();
  writeFileSync(
    join(fx.cwd, '.gitignore'),
    '/.factory/\n/docs/ledger/\n/docs/checkpoints/\n*.log\n',
  );
  git(fx.cwd, 'add', '-A');
  git(fx.cwd, '-c', 'user.name=F', '-c', 'user.email=f@e.test', 'commit', '-qm', 'ignore');
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    plant(call.cwd);
    return inner.launcher(call);
  };
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  expect(readdirSync(join(fx.tree, '.factory/quarantine', spec))).toHaveLength(1);
  expect(readdirSync(join(fx.tree, '.factory/results', spec))).toEqual([]);
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher, transport: fakeTransport(head) });
  expect(result.lines[0]).toMatchObject({ step: 'implementer' });
  expect(result.lines[0]).not.toHaveProperty('resumed');
  expect(again.calls[0]?.role).toBe('implementer');
});

const implementationResult: Behaviour = (call, packet) => ({
  schema: 'result.v1',
  spec,
  role: 'implementer',
  model: packet.model,
  tool: call.command,
  head_sha: git(call.cwd, 'rev-parse', 'HEAD'),
  started_at: '2026-12-18T10:00:00Z',
  duration_ms: 1,
  status: 'READY',
  files: ['README.md'],
  gates: [{ name: 'gate:fast', status: 'pass' }],
  deviations: [],
});

async function quarantineCommittedImplementation() {
  fx.approve();
  const inner = fakeLauncher({
    implementer: (call, packet) => {
      writeFileSync(join(call.cwd, 'README.md'), 'implementation\n');
      commitAll(call.cwd, 'implement');
      writeFileSync(only(join(call.cwd, '.factory/runs', spec), '.settings.json'), '{}\n');
      return implementationResult(call, packet);
    },
  });
  const first = await drive([], { launcher: inner.launcher });
  expect(first.exitCode).toBe(1);
  expect(first.stderr).toContain('changes outside the packet writes');
  expect(readdirSync(join(fx.tree, '.factory/quarantine', spec))).toHaveLength(1);
  expect(readdirSync(join(fx.tree, '.factory/results', spec))).toEqual([]);
  expect(states().at(-1)).toBe('implementing');
  expect(git(fx.tree, 'status', '--porcelain')).toBe('');
  expect(head()).not.toBe(git(fx.cwd, 'rev-parse', 'HEAD'));
}

it('retries a quarantined implementation with its original assignment base', async () => {
  await quarantineCommittedImplementation();
  const committedHead = head();
  const base = git(fx.cwd, 'rev-parse', 'HEAD');
  const { calls, launcher } = fakeLauncher({
    implementer: (call, packet) => {
      expect(packet.base_sha).toBe(base);
      expect(git(call.cwd, 'rev-parse', 'HEAD')).toBe(committedHead);
      return implementationResult(call, packet);
    },
  });
  const result = await drive([], { launcher, transport: fakeTransport(head) });
  expect(result.exitCode, result.stderr).toBe(0);
  expect(result.lines[0]).toMatchObject({ step: 'implementer', state_after: 'validating' });
  expect(result.lines[0]).not.toHaveProperty('resumed');
  expect(calls[0]?.role).toBe('implementer');
  expect(states().at(-1)).toBe('merged');
});

it.each([
  ['an out-of-scope commit', true, 'stray.txt'],
  ['a dirty checkout', false, 'clean checkout'],
])(
  'refuses a quarantined implementation retry with %s before launch',
  async (_, commit, reason) => {
    await quarantineCommittedImplementation();
    writeFileSync(join(fx.tree, 'stray.txt'), 'outside scope\n');
    if (commit) commitAll(fx.tree, 'add stray file');
    const before = head();
    const { calls, launcher } = fakeLauncher();
    const result = await drive([], { launcher, transport: fakeTransport(head) });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(reason);
    expect(calls).toEqual([]);
    expect(states().at(-1)).toBe('implementing');
    expect(head()).toBe(before);
  },
);

it('ignores a planted run record when resuming an interrupted session', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    throw new Error('interrupted');
  };
  await drive([], { launcher: crashing });
  writeFileSync(
    record(fx.tree),
    JSON.stringify({ outcome: 'failed', failure: 'x', write_violations: ['a'] }),
  );
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher, transport: fakeTransport(head) });
  expect(result.exitCode, result.stderr).toBe(0);
  expect(result.lines[0]).toMatchObject({ step: 'implementer', resumed: true });
});

it('links node_modules into the checkout and still resumes with ignored dependency files', async () => {
  mkdirSync(join(fx.cwd, 'node_modules/pkg'), { recursive: true });
  writeFileSync(join(fx.cwd, 'node_modules/pkg/index.js'), 'x\n');
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    throw new Error('interrupted');
  };
  await drive([], { launcher: crashing });
  const link = join(fx.tree, 'node_modules');
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(realpathSync(link)).toBe(realpathSync(join(fx.cwd, 'node_modules')));
  expect(git(fx.tree, 'status', '--porcelain')).toBe('');
  expect(mainStatus()).toBe('');
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher, transport: fakeTransport(head) });
  expect(result.exitCode, result.stderr).toBe(0);
  expect(result.lines[0]).toMatchObject({ resumed: true });
});

it('flags and quarantines a write through the node_modules link', async () => {
  mkdirSync(join(fx.cwd, 'node_modules/pkg'), { recursive: true });
  writeFileSync(join(fx.cwd, 'node_modules/pkg/index.js'), 'x\n');
  fx.approve();
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    writeFileSync(join(call.cwd, 'node_modules/pkg/index.js'), 'tampered\n');
    return inner.launcher(call);
  };
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('node_modules/pkg/index.js');
  expect(readdirSync(join(fx.tree, '.factory/quarantine', spec))).toHaveLength(1);
  expect(readdirSync(join(fx.tree, '.factory/results', spec))).toEqual([]);
});

it('quarantines the result when the launcher rejects after tampering', async () => {
  fx.approve();
  const inner = fakeLauncher();
  const launcher: Launcher = async (call) => {
    await inner.launcher(call);
    writeFileSync(join(call.cwd, '.factory/stray.txt'), 'x\n');
    throw new Error('launcher crashed');
  };
  const first = await drive([], { launcher });
  expect(first.exitCode).toBe(1);
  expect(first.stderr).toContain('launcher crashed');
  expect(readdirSync(join(fx.tree, '.factory/quarantine', spec))).toHaveLength(1);
  const again = fakeLauncher();
  const result = await drive([], { launcher: again.launcher, transport: fakeTransport(head) });
  expect(result.lines[0]).not.toHaveProperty('resumed');
  expect(again.calls[0]?.role).toBe('implementer');
});

it.each([
  ['a stale head_sha', { head_sha: 'b'.repeat(40) }, 'head_sha'],
  ['a wrong model', { model: 'other-model' }, 'model'],
  ['a missing field', { duration_ms: 'x' }, 'does not validate against result.v1'],
])('stops with the reason when a saved result has %s', async (_name, patch, reason) => {
  fx.approve();
  const inner = fakeLauncher();
  const crashing: Launcher = async (call) => {
    await inner.launcher(call);
    throw new Error('interrupted');
  };
  await drive([], { launcher: crashing });
  const dir = join(fx.tree, '.factory/results', spec);
  const file = join(dir, readdirSync(dir)[0] ?? '');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...patch }));
  const { calls, launcher } = fakeLauncher();
  const result = await drive([], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(reason);
  expect(result.stderr).not.toContain('assignment HEAD changed');
  expect(calls).toHaveLength(0);
});
