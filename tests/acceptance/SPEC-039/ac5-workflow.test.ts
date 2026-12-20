// AC5: a factory checkpoint, current or left behind by an earlier commit, lets drive, gates,
// submission and the pre-commit hook proceed; agent writes, a checkpoint no verified ledger state
// produces, and unrelated dirty files are refused.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  CHECKPOINT,
  canonical,
  cleanup,
  drive,
  type Fixture,
  fixture,
  git,
  gitRun,
  LEDGER,
  launchers,
  ledgerLines,
  project,
  read,
  SPEC,
  useHooks,
  worktreeOf,
} from './support.ts';

afterEach(cleanup);

/** Approved spec whose approved checkpoint is committed in the main checkout. */
async function committedCheckpoint(options: { tooling?: boolean } = {}): Promise<Fixture> {
  const fx = await fixture(options);
  await approve(fx);
  await git(fx.dir, 'add', CHECKPOINT);
  await git(fx.dir, 'commit', '-qm', `docs(${SPEC}): approved checkpoint`);
  return fx;
}

async function ledgerOf(root: string): Promise<string> {
  return ((await read(join(root, LEDGER))) ?? Buffer.alloc(0)).toString('utf8');
}

async function states(root: string): Promise<string[]> {
  return ledgerLines(await ledgerOf(root)).map((l) => (JSON.parse(l) as { to: string }).to);
}

describe('AC5 workflow compatibility', () => {
  it('drives to merged with a committed checkpoint left behind by the moving checkout ledger', async () => {
    const fx = await committedCheckpoint({ tooling: true });
    await useHooks(fx);
    const { launcher, sessions } = launchers();
    const run = await drive(fx, [SPEC], launcher);
    expect(run.exitCode, run.stderr).toBe(0);
    const wt = worktreeOf(fx);
    expect((await states(wt)).at(-1)).toBe('merged');
    expect(sessions.map((s) => s.role)).toEqual(['implementer', 'validator', 'pr-reviewer']);
    // The committed snapshot is behind; the working one is the factory's current projection.
    const committed = await git(wt, 'show', `HEAD:${CHECKPOINT}`);
    expect(JSON.parse(committed).state).toBe('approved');
    const current = (await read(join(wt, CHECKPOINT))) as Buffer;
    expect(JSON.parse(current.toString('utf8'))).toEqual(
      JSON.parse(canonical(project(await ledgerOf(wt)))),
    );
    // Each gate ran in the checkout that carried the generated checkpoint.
    const gates = (await readFile(join(wt, '.factory/gates.log'), 'utf8')).trim().split('\n');
    expect(gates).toEqual(['fast', 'full']);
  });

  it('the pre-commit hook accepts current and prefix checkpoints and refuses forged ones', async () => {
    const fx = await committedCheckpoint({ tooling: true });
    const first = launchers();
    // One step (the step limit then stops drive, docs/drive.md): the implementer moves to validating.
    await drive(fx, [SPEC], first.launcher, 1);
    await useHooks(fx);
    const wt = worktreeOf(fx);
    expect((await states(wt)).at(-1)).toBe('validating');
    const text = await ledgerOf(wt);
    expect(ledgerLines(text).length).toBeGreaterThanOrEqual(4);
    const commit = (message: string) => gitRun(wt, ['commit', '-q', '-m', message]);

    // The current projection.
    await git(wt, 'add', CHECKPOINT);
    const current = await commit(`chore(${SPEC}): current checkpoint`);
    expect(current.code, current.stderr).toBe(0);
    // A projection of a verified prefix (the draft event), left behind as the ledger moved on.
    await writeFile(join(wt, CHECKPOINT), `${canonical(project(text, 1))}\n`);
    await git(wt, 'add', CHECKPOINT);
    const prefix = await commit(`chore(${SPEC}): prefix checkpoint`);
    expect(prefix.code, prefix.stderr).toBe(0);

    const head = await git(wt, 'rev-parse', 'HEAD');
    const real = project(text);
    const forgeries = [
      { ...real, state: 'reviewing' },
      { ...real, tip: 'c'.repeat(64) },
      { ...project(text, 2), round: 3 },
      { ...real, notes: 'agent text' },
    ];
    for (const forged of forgeries) {
      await writeFile(join(wt, CHECKPOINT), `${JSON.stringify(forged)}\n`);
      await git(wt, 'add', CHECKPOINT);
      const refused = await commit(`chore(${SPEC}): forged checkpoint`);
      expect(refused.code, JSON.stringify(forged)).not.toBe(0);
      expect(refused.stderr).toContain(CHECKPOINT);
      expect(await git(wt, 'rev-parse', 'HEAD')).toBe(head);
    }
  });

  it('restores a checkpoint changed by a session and fails that run', async () => {
    const fx = await committedCheckpoint();
    const { launcher, sessions } = launchers((role) =>
      role === 'implementer'
        ? {
            act: async (s) => {
              const forged = { ...project(s.ledger), state: 'reviewing' };
              await writeFile(join(s.wt, CHECKPOINT), `${JSON.stringify(forged)}\n`);
            },
          }
        : {},
    );
    const run = await drive(fx, [SPEC], launcher);
    expect(run.exitCode).toBe(1);
    const wt = worktreeOf(fx);
    expect(sessions).toHaveLength(1);
    expect(await read(join(wt, CHECKPOINT))).toEqual(sessions[0]?.checkpoint);
    expect(await states(wt)).not.toContain('validating');
    expect(await ledgerOf(wt)).toBe(sessions[0]?.ledger);
  });

  it('refuses a delivery that commits a checkpoint change', async () => {
    const fx = await committedCheckpoint();
    const { launcher } = launchers((role) =>
      role === 'implementer'
        ? {
            commit: true,
            act: async (s) => {
              const forged = { ...project(s.ledger), state: 'merged' };
              await writeFile(join(s.wt, CHECKPOINT), `${JSON.stringify(forged)}\n`);
              await git(s.wt, 'add', CHECKPOINT);
              await git(s.wt, 'commit', '-qm', `fix(${SPEC}): agent checkpoint`);
            },
          }
        : {},
    );
    const run = await drive(fx, [SPEC], launcher);
    expect(run.exitCode).toBe(1);
    expect(await states(worktreeOf(fx))).not.toContain('validating');
  });

  /** A spec checkout at validating, after one implementer step of drive. */
  async function atValidating(): Promise<{ fx: Fixture; wt: string; ledger: string }> {
    const fx = await committedCheckpoint();
    await drive(fx, [SPEC], launchers().launcher, 1);
    const wt = worktreeOf(fx);
    expect((await states(wt)).at(-1)).toBe('validating');
    return { fx, wt, ledger: await ledgerOf(wt) };
  }

  it('refuses an unrelated dirty file beside the generated checkpoint', async () => {
    const { fx, wt, ledger } = await atValidating();
    expect(await git(wt, 'status', '--porcelain')).toContain(CHECKPOINT);
    await writeFile(join(wt, 'stray.txt'), 'not the factory\n');
    const stray = await drive(fx, [SPEC], launchers().launcher);
    expect(stray.exitCode).toBe(1);
    expect(await ledgerOf(wt)).toBe(ledger);
    expect((await states(wt)).at(-1)).toBe('validating');
  });

  it('refuses a working checkpoint that no verified ledger state produces', async () => {
    const { fx, wt, ledger } = await atValidating();
    const forged = { ...project(ledger), state: 'reviewing' };
    await writeFile(join(wt, CHECKPOINT), `${JSON.stringify(forged)}\n`);
    const run = await drive(fx, [SPEC], launchers().launcher);
    expect(run.exitCode).toBe(1);
    expect(await ledgerOf(wt)).toBe(ledger);
  });

  it('accepts the committed checkpoint left behind as the ledger moved ahead', async () => {
    const { fx, wt } = await atValidating();
    await git(wt, 'checkout', '--', CHECKPOINT);
    expect(JSON.parse(((await read(join(wt, CHECKPOINT))) as Buffer).toString('utf8')).state).toBe(
      'approved',
    );
    const resumed = await drive(fx, [SPEC], launchers().launcher);
    expect(resumed.exitCode, resumed.stderr).toBe(0);
    expect((await states(wt)).at(-1)).toBe('merged');
    expect(JSON.parse(((await read(join(wt, CHECKPOINT))) as Buffer).toString('utf8'))).toEqual(
      JSON.parse(canonical(project(await ledgerOf(wt)))),
    );
  });
});
