import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { approvedFixture, cleanup, cli, fixture, SPEC } from '../SPEC-018/support.ts';
import {
  CHECKPOINT,
  CHECKPOINT_DIR,
  expectCurrentCheckpoint,
  expectedLine,
  ledgerText,
  project,
  raw,
  tryApprove,
} from './support.ts';

const outside: string[] = [];

async function externalDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'spec019-outside-'));
  outside.push(dir);
  return dir;
}

async function bytesOf(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const name of await readdir(dir))
    files[name] = (await readFile(join(dir, name))).toString('hex');
  return files;
}

describe('SPEC-019 AC4: safe writes', () => {
  afterEach(async () => {
    await cleanup();
    await Promise.all(outside.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('AC4: rejected transitions change neither the ledger nor the checkpoint', async () => {
    const fx = await fixture();
    const ledger = await ledgerText(fx.dir);
    const checkpoint = await readFile(join(fx.dir, CHECKPOINT));

    const forgedToken = await raw(fx.dir, fx.env, ['approve', SPEC], 'not-a-valid-token\n');
    expect(forgedToken.code).not.toBe(0);
    expect(forgedToken.stderr.trim().length).toBeGreaterThan(0);
    // A draft cannot be assigned work before approval.
    const early = await raw(fx.dir, fx.env, ['next', SPEC]);
    expect(early.code).not.toBe(0);

    expect(await ledgerText(fx.dir)).toBe(ledger);
    expect((await readFile(join(fx.dir, CHECKPOINT))).equals(checkpoint)).toBe(true);
    expect(await readdir(join(fx.dir, CHECKPOINT_DIR))).toEqual([`${SPEC}.json`]);
  }, 10_000);

  for (const kind of ['file', 'directory'] as const) {
    it(`AC4: a symbolic link on the checkpoint ${kind} path is refused before append and never followed`, async () => {
      const fx = await fixture();
      const target = await externalDir();
      await writeFile(join(target, `${SPEC}.json`), 'external original\n');
      if (kind === 'file') {
        await rm(join(fx.dir, CHECKPOINT));
        await symlink(join(target, `${SPEC}.json`), join(fx.dir, CHECKPOINT));
      } else {
        await rm(join(fx.dir, CHECKPOINT_DIR), { recursive: true });
        await symlink(target, join(fx.dir, CHECKPOINT_DIR));
      }
      const link = kind === 'file' ? CHECKPOINT : CHECKPOINT_DIR;
      const ledger = await ledgerText(fx.dir);
      const external = await bytesOf(target);

      const out = await tryApprove(fx);
      expect(out.code).not.toBe(0);
      expect(out.stderr.trim().length).toBeGreaterThan(0);
      expect(await ledgerText(fx.dir)).toBe(ledger);
      expect(await bytesOf(target)).toEqual(external);
      expect((await lstat(join(fx.dir, link))).isSymbolicLink()).toBe(true);

      // With the link gone, the same transition succeeds and publishes a regular file.
      await rm(join(fx.dir, link));
      if (kind === 'directory') await mkdir(join(fx.dir, CHECKPOINT_DIR));
      const retry = await tryApprove(fx);
      expect(retry.code, retry.stderr).toBe(0);
      await expectCurrentCheckpoint(fx.dir);
      expect(await bytesOf(target)).toEqual(external);
    }, 10_000);
  }

  it('AC4: a replacement failure after append leaves one verified append, the committed tip in the error and recoverable context', async () => {
    const fx = await approvedFixture();
    const dir = join(fx.dir, CHECKPOINT_DIR);
    const ledgerBefore = await ledgerText(fx.dir);
    const checkpointBefore = await readFile(join(fx.dir, CHECKPOINT));
    const linesBefore = ledgerBefore.split('\n').filter((line) => line !== '').length;

    await chmod(dir, 0o555);
    // approved -> implementing is appended when the implementer packet is issued.
    const out = await raw(fx.dir, fx.env, ['next', SPEC]).finally(() => chmod(dir, 0o755));
    expect(await readdir(dir)).toEqual([`${SPEC}.json`]);
    const ledgerAfter = await ledgerText(fx.dir);
    expect(ledgerAfter.startsWith(ledgerBefore)).toBe(true);
    expect(ledgerAfter.split('\n').filter((line) => line !== '').length).toBe(linesBefore + 1);
    const committed = project(ledgerAfter);
    expect(committed.state).toBe('implementing');

    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain(String(committed.tip));
    expect(out.stderr).toMatch(/checkpoint/i);
    expect((await readFile(join(fx.dir, CHECKPOINT))).equals(checkpointBefore)).toBe(true);

    const verified = await cli(fx, ['ledger', 'verify', SPEC]);
    expect(verified.code, verified.stderr).toBe(0);
    const context = await raw(fx.dir, fx.env, ['context', SPEC]);
    expect(context.code, context.stderr).toBe(0);
    expect(context.stdout).toBe(expectedLine(committed));
  }, 10_000);
});
