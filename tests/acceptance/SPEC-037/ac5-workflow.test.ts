// AC5: a factory checkpoint derived from the verified ledger, current or left behind when the
// checkout ledger moved ahead, lets drive, the hook and submit progress; agent checkpoint writes,
// checkpoints that no verified ledger state produces and unrelated dirty files are refused.
import { chmodSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup as cleanupDrive,
  SPEC as DRIVE_SPEC,
  drive,
  fakeLaunchers,
  recordingTransport,
  worktreeOf,
} from '../SPEC-018/support.ts';
import {
  CHECKPOINT,
  canonical,
  LEDGER,
  project,
  projectPrefix,
  Repo,
  repoRoot,
  SPEC,
} from './support.ts';

let ready: Repo;

beforeAll(() => {
  ready = Repo.create('ac5');
  ready.draft();
  const a = ready.tryApprove();
  if (a.status !== 0) throw new Error(a.stderr);
  ready.branch();
  ready.prepareImplementer('ready');
}, 30_000);

afterAll(() => ready?.cleanup());

function forged(fx: Repo, change: Record<string, unknown>): string {
  return `${JSON.stringify({ ...(JSON.parse(fx.read(CHECKPOINT)) as object), ...change })}\n`;
}

function refused(fx: Repo, ledger: string): void {
  const r = fx.factory(['submit', SPEC]);
  expect(r.status, r.stdout).not.toBe(0);
  expect(r.stderr.trim().length).toBeGreaterThan(0);
  expect(fx.read(LEDGER)).toBe(ledger);
  expect(fx.status().state).toBe('implementing');
}

function progresses(fx: Repo): void {
  const r = fx.factory(['submit', SPEC]);
  expect(r.status, r.stderr).toBe(0);
  expect(fx.status().state).toBe('validating');
  expect(fx.read(CHECKPOINT)).toBe(canonical(project(fx.read(LEDGER))));
}

function hook(fx: Repo): void {
  const script = join(repoRoot, 'scripts/hooks/pre-commit.ts');
  fx.write('.hooks/pre-commit', `#!/bin/sh\nexec node "${script}" "$@"\n`);
  chmodSync(fx.path('.hooks/pre-commit'), 0o755);
  fx.gitOk('config', 'core.hooksPath', '.hooks');
  fx.write('.git/info/exclude', '.hooks/\n');
}

describe('AC5: workflow compatibility at submit', () => {
  it('the spec checkout holds the current generated checkpoint beside the work', () => {
    expect(ready.read(CHECKPOINT)).toBe(canonical(project(ready.read(LEDGER))));
  });

  it('submit progresses with the current generated checkpoint and refreshes it', () => {
    const fx = ready.copy('ac5-current');
    try {
      progresses(fx);
      expect(fx.next()).toMatchObject({ role: 'validator' });
    } finally {
      fx.cleanup();
    }
  });

  it('submit progresses with a checkpoint left behind when the ledger moved ahead', () => {
    const fx = ready.copy('ac5-stale');
    try {
      fx.write(CHECKPOINT, canonical(projectPrefix(fx.read(LEDGER), 2)));
      progresses(fx);
    } finally {
      fx.cleanup();
    }
  });

  it('submit progresses when the copied checkout has no checkpoint', () => {
    const fx = ready.copy('ac5-none');
    try {
      rmSync(fx.path(CHECKPOINT));
      progresses(fx);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses a checkpoint that no verified ledger state produces', () => {
    const fx = ready.copy('ac5-forged');
    try {
      const ledger = fx.read(LEDGER);
      fx.write(CHECKPOINT, forged(fx, { state: 'reviewing' }));
      refused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses an agent commit that writes the checkpoint', () => {
    const fx = ready.copy('ac5-agent');
    try {
      const ledger = fx.read(LEDGER);
      fx.write(CHECKPOINT, forged(fx, { round: 5 }));
      fx.gitOk('add', CHECKPOINT);
      fx.gitOk('commit', '-q', '--no-verify', '-m', 'chore(fixture): agent writes checkpoint');
      refused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses unrelated untracked and modified files beside the checkpoint', () => {
    for (const [label, rel, text] of [
      ['untracked', 'notes.txt', 'stray\n'],
      ['modified', 'src/feature.ts', 'export const value = -1;\n'],
    ] as const) {
      const fx = ready.copy(`ac5-dirty-${label}`);
      try {
        const ledger = fx.read(LEDGER);
        fx.write(rel, text);
        refused(fx, ledger);
      } finally {
        fx.cleanup();
      }
    }
  });
});

describe('AC5: workflow compatibility at the pre-commit hook', () => {
  it('accepts a current or stale-but-verified checkpoint and refuses a forged one', () => {
    const fx = ready.copy('ac5-hook');
    try {
      hook(fx);
      fx.write('src/a.ts', 'export const a = 1;\n');
      fx.gitOk('add', 'src/a.ts', CHECKPOINT);
      const current = fx.git('commit', '-q', '-m', 'feat(fixture): add a');
      expect(current.status, current.stderr).toBe(0);

      fx.write('src/b.ts', 'export const b = 1;\n');
      fx.write(CHECKPOINT, canonical(projectPrefix(fx.read(LEDGER), 1)));
      fx.gitOk('add', 'src/b.ts', CHECKPOINT);
      const stale = fx.git('commit', '-q', '-m', 'feat(fixture): add b');
      expect(stale.status, stale.stderr).toBe(0);

      fx.write(CHECKPOINT, forged(fx, { state: 'merged' }));
      fx.gitOk('add', CHECKPOINT);
      const head = fx.head();
      const bad = fx.git('commit', '-q', '-m', 'chore(fixture): forge checkpoint');
      expect(bad.status).not.toBe(0);
      expect(`${bad.stdout}${bad.stderr}`).toContain(CHECKPOINT);
      expect(fx.head()).toBe(head);
    } finally {
      fx.cleanup();
    }
  });
});

describe('AC5: workflow compatibility in drive', () => {
  afterEach(cleanupDrive);
  const cp = `docs/checkpoints/${DRIVE_SPEC}.json`;
  const ledger = `docs/ledger/${DRIVE_SPEC}.jsonl`;

  it('drive reaches merged with factory checkpoints in the main checkout and the spec checkout', async () => {
    const fx = await approvedFixture();
    const { launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [DRIVE_SPEC], { launcher, transport: recordingTransport() });
    expect(result.exitCode, `${result.stderr}${result.error ?? ''}`).toBe(0);
    const wt = worktreeOf(fx);
    const text = await readFile(join(wt, ledger), 'utf8');
    expect(project(text).state).toBe('merged');
    expect(await readFile(join(wt, cp), 'utf8')).toBe(canonical(project(text)));
  }, 10_000);

  it('drive progresses with a checkpoint left behind when the checkout ledger moved ahead', async () => {
    const fx = await approvedFixture();
    const first = fakeLaunchers(fx);
    await drive(fx, [DRIVE_SPEC], { launcher: first.launcher, maxSteps: 1 });
    const wt = worktreeOf(fx);
    const text = await readFile(join(wt, ledger), 'utf8');
    expect(text.trim().split('\n').length).toBeGreaterThanOrEqual(3);
    await writeFile(join(wt, cp), canonical(projectPrefix(text, 2)));

    const second = fakeLaunchers(fx);
    const result = await drive(fx, [DRIVE_SPEC], {
      launcher: second.launcher,
      transport: recordingTransport(),
    });
    expect(result.exitCode, `${result.stderr}${result.error ?? ''}`).toBe(0);
    const final = await readFile(join(wt, ledger), 'utf8');
    expect(project(final).state).toBe('merged');
    expect(await readFile(join(wt, cp), 'utf8')).toBe(canonical(project(final)));
  }, 10_000);

  it('drive refuses a checkpoint that no verified ledger state produces', async () => {
    const fx = await approvedFixture();
    const first = fakeLaunchers(fx);
    await drive(fx, [DRIVE_SPEC], { launcher: first.launcher, maxSteps: 1 });
    const wt = worktreeOf(fx);
    const before = await readFile(join(wt, ledger), 'utf8');
    const current = JSON.parse(await readFile(join(wt, cp), 'utf8')) as Record<string, unknown>;
    await writeFile(join(wt, cp), `${JSON.stringify({ ...current, state: 'merged' })}\n`);

    const second = fakeLaunchers(fx);
    const result = await drive(fx, [DRIVE_SPEC], {
      launcher: second.launcher,
      transport: recordingTransport(),
    });
    expect(result.exitCode).not.toBe(0);
    expect(await readFile(join(wt, ledger), 'utf8')).toBe(before);
    expect(project(before).state).not.toBe('merged');
  }, 10_000);
});
