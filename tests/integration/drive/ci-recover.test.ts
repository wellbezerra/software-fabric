import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { RequiredCheck } from '../../../src/github/index.ts';
import { verifyHistory } from '../../../src/ledger/index.ts';
import {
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
  const file = join(fx.cwd, 'models.yaml');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      /(validator:\n {6}model: )claude-opus-5-5/,
      '$1claude-haiku-5-5',
    ),
  );
  commitAll(fx.cwd, 'models');
});
afterEach(() => fx.cleanup());

const head = () => git(fx.tree, 'rev-parse', 'HEAD');
const events = () => verifyHistory(fx.tree, spec).events;
const drive = (args: string[], extra: Parameters<typeof runDrive>[2] = {}) =>
  runDrive(fx.cwd, args, extra);

type Checks = (sha: string) => RequiredCheck[];
const checks =
  (gate: string | null, commits: string | null = 'success'): Checks =>
  (sha) => [
    ...(gate ? [{ name: 'gate', trusted: true, headSha: sha, conclusion: gate }] : []),
    ...(commits ? [{ name: 'commits', trusted: true, headSha: sha, conclusion: commits }] : []),
  ];

function transportWith(make: Checks) {
  const transport = fakeTransport(head);
  (
    transport.requiredChecks as { mockImplementation(fn: () => Promise<RequiredCheck[]>): void }
  ).mockImplementation(async () => make(head()));
  return transport;
}

/** Drives a spec to awaiting_merge: CI reports a failed gate at the merge check. */
async function awaiting() {
  fx.approve();
  const run = await drive([], {
    launcher: fakeLauncher().launcher,
    transport: transportWith(checks('failure')),
  });
  expect(run.exitCode).toBe(1);
  expect(events().at(-1)?.to).toBe('awaiting_merge');
}

it('AC1 reopens once and assigns a blind validator', async () => {
  await awaiting();
  const before = events();
  const { calls, launcher } = fakeLauncher();
  // The gate fails on the approved SHA; once the validator ran, the new SHA passes.
  const transport = transportWith((sha) => checks(calls.length > 0 ? 'success' : 'failure')(sha));
  const run = await drive(['--recover', 'test', '--escalate'], { launcher, transport });
  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.lines[0]).toMatchObject({ step: 'reopen', state_before: 'awaiting_merge' });
  const after = events();
  expect(after.slice(0, before.length)).toEqual(before);
  const reopened = after[before.length];
  expect(reopened).toMatchObject({
    from: 'awaiting_merge',
    to: 'blocked',
    failure: 'test',
    pr: 7,
    sha: before.at(-1)?.sha,
  });
  expect(calls[0]?.role).toBe('validator');
  expect(after.at(-1)?.to).toBe('merged');
  expect(after.filter((event) => event.from === 'awaiting_merge')).toHaveLength(2);
});

it('AC2 refuses unsafe evidence without side effects', async () => {
  await awaiting();
  const history = JSON.stringify(events());
  const cases: [string, Checks][] = [
    ['missing', checks(null)],
    [
      'pending',
      (sha) => [
        { name: 'gate', trusted: true, headSha: sha, conclusion: null },
        ...checks(null)(sha),
      ],
    ],
    ['cancelled', checks('cancelled')],
    ['success', checks('success')],
    ['commits failed', checks('failure', 'failure')],
    ['wrong sha', (sha) => checks('failure')(sha).map((c) => ({ ...c, headSha: 'c'.repeat(40) }))],
    ['untrusted', (sha) => checks('failure')(sha).map((c) => ({ ...c, trusted: false }))],
    ['ambiguous', (sha) => [...checks('failure')(sha), ...checks('failure')(sha)]],
  ];
  for (const [name, make] of cases) {
    const { calls, launcher } = fakeLauncher();
    const transport = transportWith(make);
    const run = await drive(['--recover', 'test'], { launcher, transport });
    expect(run.exitCode, name).toBe(1);
    expect(calls, name).toEqual([]);
    expect(JSON.stringify(events()), name).toBe(history);
    expect(transport.push, name).not.toHaveBeenCalled();
    expect(transport.merge, name).not.toHaveBeenCalled();
  }
  git(fx.tree, 'commit', '--allow-empty', '-qm', 'moved');
  const run = await drive(['--recover', 'test'], {
    launcher: fakeLauncher().launcher,
    transport: transportWith(checks('failure')),
  });
  expect(run.exitCode).toBe(1);
  expect(JSON.stringify(events())).toBe(history);
});

it('AC6 refuses implementation recovery and keeps ordinary drive', async () => {
  await awaiting();
  const history = JSON.stringify(events());
  const run = await drive(['--recover', 'implementation'], {
    launcher: fakeLauncher().launcher,
    transport: transportWith(checks('failure')),
  });
  expect(run.exitCode).toBe(1);
  expect(JSON.stringify(events())).toBe(history);
  const plain = await drive([], { transport: transportWith(checks('failure')) });
  expect(plain.exitCode).toBe(1);
  expect(JSON.stringify(events())).toBe(history);
});
