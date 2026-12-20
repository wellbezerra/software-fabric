import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fixture } from '../SPEC-018/support.ts';
import {
  approveWith,
  CHECKPOINT,
  cleanup,
  commitFiles,
  context,
  events,
  expectCurrentCheckpoint,
  type Fixture,
  ledgerBytes,
  line,
  nextPacket,
  openFixture,
  type Packet,
  project,
  readCheckpoint,
  readyBody,
  run,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

const outside: string[] = [];
afterEach(async () => {
  await Promise.all(outside.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});

async function externalDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec040-outside-'));
  outside.push(dir);
  return dir;
}

/** An implementer READY result ready to submit (approved to implementing by `next`). */
async function readyToSubmit(fx: Fixture): Promise<void> {
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  await writeResult(fx.dir, issued.packet as Packet, readyBody);
}

describe('SPEC-040 AC4: safe writes', () => {
  afterEach(cleanup);

  it('AC4: a rejected transition leaves the ledger and the checkpoint unchanged', async () => {
    const fx = await fixture();
    const approved = await approveWith(fx);
    expect(approved.code, approved.stderr).toBe(0);
    const ledger = await ledgerBytes(fx.dir);
    const checkpoint = await readCheckpoint(fx.dir);
    expect(checkpoint).toBeDefined();

    // A replayed approval token is refused.
    const replay = await approveWith(fx, approved.token);
    expect(replay.code).not.toBe(0);
    expect((await ledgerBytes(fx.dir)).equals(ledger)).toBe(true);
    expect((await readCheckpoint(fx.dir))?.equals(checkpoint as Buffer)).toBe(true);

    // A result bound to another model is refused at submit.
    const issued = await nextPacket(fx);
    expect(issued.code, issued.stderr).toBe(0);
    const afterNext = await ledgerBytes(fx.dir);
    const checkpointAfterNext = await readCheckpoint(fx.dir);
    expect(checkpointAfterNext?.equals(checkpoint as Buffer)).toBe(false);
    await writeResult(
      fx.dir,
      { ...(issued.packet as Packet), model: 'not-the-assigned-model' },
      readyBody,
    );
    const refused = await submit(fx);
    expect(refused.code).not.toBe(0);
    expect((await ledgerBytes(fx.dir)).equals(afterNext)).toBe(true);
    expect((await readCheckpoint(fx.dir))?.equals(checkpointAfterNext as Buffer)).toBe(true);
  }, 10_000);

  it('AC4: a symbolic link on the checkpoint path is refused before append and its target is untouched', async () => {
    for (const shape of ['file', 'directory'] as const) {
      const fx = await openFixture();
      await readyToSubmit(fx);
      const ledger = await ledgerBytes(fx.dir);
      const target = await externalDir();
      const targetFile = join(target, `${SPEC}.json`);
      await writeFile(targetFile, 'external bytes\n');
      const checkpointPath = join(fx.dir, CHECKPOINT);
      if (shape === 'file') {
        await rm(checkpointPath, { force: true });
        await symlink(targetFile, checkpointPath);
      } else {
        await rm(join(fx.dir, 'docs/checkpoints'), { recursive: true, force: true });
        await symlink(target, join(fx.dir, 'docs/checkpoints'));
      }

      const out = await submit(fx);
      expect(out.code, shape).not.toBe(0);
      expect(out.stderr.trim(), shape).not.toBe('');
      expect((await ledgerBytes(fx.dir)).equals(ledger), `${shape}: ledger unchanged`).toBe(true);
      expect(await readFile(targetFile, 'utf8'), `${shape}: target unchanged`).toBe(
        'external bytes\n',
      );
      const linkPath = shape === 'file' ? checkpointPath : join(fx.dir, 'docs/checkpoints');
      expect((await lstat(linkPath)).isSymbolicLink(), `${shape}: link kept`).toBe(true);
      await cleanup();
    }
  }, 10_000);

  it('AC4: a replacement failure after the append reports the committed tip, keeps one verified append and leaves context recoverable', async () => {
    const fx = await openFixture();
    await readyToSubmit(fx);
    const ledger = await ledgerBytes(fx.dir);
    const checkpoint = await readCheckpoint(fx.dir);
    const count = (await events(fx.dir)).length;
    const dir = join(fx.dir, 'docs/checkpoints');
    // Injected failure: the checkpoint directory refuses the temporary file of the replacement.
    await chmod(dir, 0o555);
    let out: Awaited<ReturnType<typeof submit>>;
    try {
      out = await submit(fx);
    } finally {
      await chmod(dir, 0o755);
    }

    const after = await ledgerBytes(fx.dir);
    expect((await events(fx.dir)).length, out.stderr).toBe(count + 1);
    expect(after.subarray(0, ledger.length).equals(ledger)).toBe(true);
    const tip = project(after).tip as string;
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain(tip);
    expect(out.stderr.toLowerCase()).toContain('checkpoint');
    expect((await readCheckpoint(fx.dir))?.equals(checkpoint as Buffer)).toBe(true);
    const verified = await run(fx, ['ledger', 'verify', SPEC]);
    expect(verified.code, verified.stderr).toBe(0);

    // Context recovers the committed state from the ledger without writing the snapshot.
    const recovered = await context(fx, [SPEC]);
    expect(recovered.code, recovered.stderr).toBe(0);
    expect(recovered.stdout).toBe(line(project(after)));
    expect((await readCheckpoint(fx.dir))?.equals(checkpoint as Buffer)).toBe(true);
    expect((await events(fx.dir)).length).toBe(count + 1);

    // The next successful transition refreshes the file.
    const validator = await nextPacket(fx);
    expect(validator.code, validator.stderr).toBe(0);
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/round-one.test.ts`]: '// round one\n' },
      `test(${SPEC}): round one acceptance`,
    );
    await writeResult(fx.dir, validator.packet as Packet, await validatedBody(fx.dir));
    const next = await submit(fx);
    expect(next.code, next.stderr).toBe(0);
    expect(await expectCurrentCheckpoint(fx)).toMatchObject({ state: 'reviewing' });
  }, 10_000);
});
