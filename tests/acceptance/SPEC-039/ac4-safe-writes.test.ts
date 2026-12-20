// AC4: a rejected transition or a symlinked checkpoint path changes nothing; a replacement failure
// after the append leaves exactly one verified append, names the committed tip and keeps context.
import { generateKeyPairSync } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdtemp,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approve,
  approveWith,
  CHECKPOINT,
  canonical,
  cleanup,
  cli,
  fixture,
  LEDGER,
  ledgerLines,
  project,
  read,
  SPEC,
  token,
  tree,
} from './support.ts';

const outside: string[] = [];
afterEach(async () => {
  await Promise.all(outside.splice(0).map((p) => rm(p, { recursive: true, force: true })));
  await cleanup();
});

async function outsideDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'factory-spec039-outside-'));
  outside.push(dir);
  return dir;
}

describe('AC4 safe writes', () => {
  it('a rejected transition leaves the ledger and checkpoint bytes unchanged', async () => {
    const fx = await fixture();
    const ledger = await read(join(fx.dir, LEDGER));
    const checkpoint = await read(join(fx.dir, CHECKPOINT));
    expect(checkpoint).not.toBeNull();
    const before = await tree(fx.dir);

    // A token signed by a key that is not the owner's.
    const stranger = generateKeyPairSync('ed25519').privateKey;
    const forged = await approveWith(fx, await token(fx, stranger));
    expect(forged.code).toBe(1);
    // A malformed token.
    const malformed = await approveWith(fx, 'not-a-token');
    expect(malformed.code).not.toBe(0);
    // An assignment from draft.
    const next = await cli(fx, ['next', SPEC]);
    expect(next.code).not.toBe(0);
    expect(await read(join(fx.dir, LEDGER))).toEqual(ledger);
    expect(await read(join(fx.dir, CHECKPOINT))).toEqual(checkpoint);
    const after = await tree(fx.dir);
    for (const path of [LEDGER, CHECKPOINT]) expect(after[path]).toBe(before[path]);
    expect(Object.keys(after).filter((p) => p.startsWith('docs/'))).toEqual(
      Object.keys(before).filter((p) => p.startsWith('docs/')),
    );

    // A replayed approval after a real one is refused the same way.
    const used = await token(fx);
    expect((await approveWith(fx, used)).code).toBe(0);
    const approvedLedger = await read(join(fx.dir, LEDGER));
    const approvedCheckpoint = await read(join(fx.dir, CHECKPOINT));
    expect((await approveWith(fx, used)).code).toBe(1);
    expect(await read(join(fx.dir, LEDGER))).toEqual(approvedLedger);
    expect(await read(join(fx.dir, CHECKPOINT))).toEqual(approvedCheckpoint);
  });

  it('refuses a symlinked checkpoint file before the append and never writes its target', async () => {
    const fx = await fixture();
    const value = await token(fx);
    const ext = await outsideDir();
    const target = join(ext, 'target.json');
    await writeFile(target, 'external bytes\n');
    await rm(join(fx.dir, CHECKPOINT));
    await symlink(target, join(fx.dir, CHECKPOINT));
    const ledger = await read(join(fx.dir, LEDGER));

    const run = await approveWith(fx, value);
    expect(run.code).not.toBe(0);
    expect(run.stderr.trim()).not.toBe('');
    expect(await read(join(fx.dir, LEDGER))).toEqual(ledger);
    expect(await readFile(target, 'utf8')).toBe('external bytes\n');
    expect((await lstat(join(fx.dir, CHECKPOINT))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(fx.dir, CHECKPOINT))).toBe(target);
  });

  it('refuses a symlinked checkpoint directory and writes nothing through it', async () => {
    const fx = await fixture();
    const value = await token(fx);
    const ext = await outsideDir();
    await rm(join(fx.dir, 'docs/checkpoints'), { recursive: true });
    await symlink(ext, join(fx.dir, 'docs/checkpoints'));
    const ledger = await read(join(fx.dir, LEDGER));

    const run = await approveWith(fx, value);
    expect(run.code).not.toBe(0);
    expect(await read(join(fx.dir, LEDGER))).toEqual(ledger);
    expect(await tree(ext)).toEqual({});
  });

  it('reports the committed tip when replacement fails after the append, and context recovers', async () => {
    const fx = await fixture();
    const value = await token(fx);
    const draftLedger = await readFile(join(fx.dir, LEDGER), 'utf8');
    const checkpoint = await read(join(fx.dir, CHECKPOINT));
    const dir = join(fx.dir, 'docs/checkpoints');
    // The directory refuses new entries, so the temporary file and the replacement fail.
    await chmod(dir, 0o555);
    let run: Awaited<ReturnType<typeof approveWith>>;
    try {
      run = await approveWith(fx, value);
    } finally {
      await chmod(dir, 0o755);
    }
    const text = await readFile(join(fx.dir, LEDGER), 'utf8');
    expect(ledgerLines(text)).toHaveLength(ledgerLines(draftLedger).length + 1);
    expect(text.startsWith(draftLedger)).toBe(true);
    const committed = project(text);
    expect(committed.state).toBe('approved');
    expect(run.stderr).toContain(committed.tip);
    expect(run.stderr.toLowerCase()).toContain('checkpoint');
    expect((await cli(fx, ['ledger', 'verify', SPEC])).code).toBe(0);
    // The old snapshot stays as it was; nothing replays the event to repair it.
    expect(await read(join(fx.dir, CHECKPOINT))).toEqual(checkpoint);
    const context = await cli(fx, ['context', SPEC]);
    expect(context).toEqual({ code: 0, stdout: `${canonical(committed)}\n`, stderr: '' });
    // No temporary file is left behind in the checkpoint directory.
    expect(Object.keys(await tree(dir))).toEqual([`${SPEC}.json`]);
    // A retry of the same approval is refused: the token's tip was consumed by the append.
    expect((await approveWith(fx, value)).code).toBe(1);
    expect(await readFile(join(fx.dir, LEDGER), 'utf8')).toBe(text);
  });

  it('the next successful transition refreshes a snapshot lost to a publication error', async () => {
    const fx = await fixture();
    // Draft checkpoint moved away: publishing approval then succeeds and recreates it.
    await rename(join(fx.dir, CHECKPOINT), join(fx.dir, 'draft.json'));
    await approve(fx);
    const text = await readFile(join(fx.dir, LEDGER), 'utf8');
    const bytes = (await read(join(fx.dir, CHECKPOINT))) as Buffer;
    expect(JSON.parse(bytes.toString('utf8'))).toEqual(JSON.parse(canonical(project(text))));
  });
});
