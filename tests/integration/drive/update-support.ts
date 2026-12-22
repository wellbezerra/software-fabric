import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import type { DeliveryTransport } from '../../../src/github/index.ts';
import { verifyHistory } from '../../../src/ledger/index.ts';
import type { LaunchSpec } from '../../../src/run/types.ts';
import type { Packet } from '../../../src/workflow/assignment.ts';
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

/** The fixture of the running test; `useFixture` makes one per test. */
export const state = { fx: undefined as unknown as Fixture };

export function useFixture() {
  beforeEach(() => {
    state.fx = makeFixture();
  });
  afterEach(() => state.fx.cleanup());
}

export const events = () => verifyHistory(state.fx.tree, spec).events;
export const steps = (lines: Record<string, unknown>[]) => lines.map((line) => line.step);
export const text = (path: string, content: string, dir = state.fx.cwd) =>
  writeFileSync(join(dir, path), content);

/** Seeds README.md and notes.txt on the main checkout, then a local `develop` that changes them. */
export function seed(changes: Record<string, string>) {
  const { cwd } = state.fx;
  text('README.md', 'one\ntwo\nthree\n');
  text('notes.txt', 'one\ntwo\nthree\n');
  commitAll(cwd, 'docs: seed');
  git(cwd, 'checkout', '-q', '-b', 'develop');
  for (const [path, content] of Object.entries(changes)) text(path, content);
  commitAll(cwd, 'docs: develop moves');
  const develop = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'fixture');
  return develop;
}

export const conflicting = { 'README.md': 'one\ndevelop\nthree\n', 'develop-only.txt': 'new\n' };

export const result = (call: LaunchSpec, packet: Packet, extra: Record<string, unknown> = {}) => ({
  schema: 'result.v1',
  spec,
  role: packet.role,
  model: packet.model,
  tool: call.command,
  head_sha: git(call.cwd, 'rev-parse', 'HEAD'),
  started_at: '2026-12-18T10:00:00Z',
  duration_ms: 1,
  status: 'READY',
  files: [],
  gates: [{ name: 'gate:fast', status: 'pass' }],
  deviations: [],
  ...extra,
});

/** A pr-reviewer or validator result: the implementer fields of `result` are dropped. */
export const verdictResult = (
  call: LaunchSpec,
  packet: Packet,
  extra: Record<string, unknown>,
) => ({
  ...result(call, packet),
  status: undefined,
  gates: undefined,
  files: undefined,
  deviations: undefined,
  ...extra,
});

export const mergeDevelop = (call: LaunchSpec, packet: Packet) =>
  spawnSync('git', ['merge', '--no-ff', '--no-commit', packet.update?.develop_sha ?? ''], {
    cwd: call.cwd,
    encoding: 'utf8',
  });

export type Merge = (call: LaunchSpec, packet: Packet) => Record<string, unknown> | null;

export function defaultUpdate(call: LaunchSpec, packet: Packet) {
  mergeDevelop(call, packet);
  text('README.md', 'one\nresolved\nthree\n', call.cwd);
  commitAll(call.cwd, 'chore(SPEC-009): merge develop');
  return result(call, packet);
}

/** The implementer: the first delivery changes README.md; an update delivery runs `update`. */
export const implementer =
  (update: Merge = defaultUpdate): Behaviour =>
  (call, packet) => {
    if (packet.update) return update(call, packet);
    text('README.md', 'one\nspec\nthree\n', call.cwd);
    commitAll(call.cwd, 'feat: spec change');
    return result(call, packet, { files: ['README.md'] });
  };

export interface World {
  remote: string;
  developHead: string | null;
  transport: DeliveryTransport & { push: ReturnType<typeof vi.fn> };
}

/** A transport whose spec branch moves only by push and whose develop head is `developHead`. */
export function world(developHead: string | null): World {
  const current: World = { remote: 'a'.repeat(40), developHead, transport: undefined as never };
  current.transport = {
    ...fakeTransport(() => current.remote),
    branchHead: vi.fn(async (name: string) =>
      name === 'develop' ? current.developHead : current.remote,
    ),
    push: vi.fn(async (_branch: string, sha: string) => {
      current.remote = sha;
    }),
  };
  return current;
}

export const run = (
  w: World,
  behaviours: Parameters<typeof fakeLauncher>[0],
  args: string[] = [],
  maxSteps?: number,
) => {
  const launched = fakeLauncher(behaviours);
  return {
    launched,
    done: runDrive(state.fx.cwd, args, {
      launcher: launched.launcher,
      transport: w.transport,
      ...(maxSteps ? { maxSteps } : {}),
    }),
  };
};
