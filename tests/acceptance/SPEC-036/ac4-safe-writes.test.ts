// AC4: rejected and unsafe writes change nothing; a failure after the append leaves one verified
// append, recoverable context, and no replay.
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkpointRel,
  Fixture,
  ledgerRel,
  line,
  projectLedger,
  SPEC,
  sha256,
  snapshotTree,
  tempDir,
} from './support.ts';

let draft: Fixture;

beforeAll(() => {
  draft = new Fixture('ac4');
  draft.createDraft();
}, 20_000);

afterAll(() => draft?.cleanup());

describe('AC4: safe writes', () => {
  it('a rejected transition leaves the ledger and the checkpoint unchanged', () => {
    const fx = draft.clone('ac4-rejected');
    try {
      const ledger = fx.read(ledgerRel);
      const checkpoint = fx.read(checkpointRel);
      const challenge = fx.must(['challenge', SPEC]).stdout.replace(/\n$/, '');
      const forgedToken = `${Buffer.from(challenge).toString('base64url')}.${Buffer.alloc(64).toString('base64url')}`;

      const r = fx.factory(['approve', SPEC], {
        input: forgedToken,
        env: fx.ownerEnv(),
      });
      const r2 = fx.factory(['submit', SPEC]);

      expect(r.status).not.toBe(0);
      expect(r2.status).not.toBe(0);
      expect(fx.read(ledgerRel)).toBe(ledger);
      expect(fx.read(checkpointRel)).toBe(checkpoint);
    } finally {
      fx.cleanup();
    }
  });

  it('refuses a symbolic link at the checkpoint file before appending', () => {
    const fx = draft.clone('ac4-symfile');
    const outside = tempDir('ac4-outside');
    try {
      const target = join(outside, 'target.json');
      writeFileSync(target, 'EXTERNAL TARGET\n');
      rmSync(fx.path(checkpointRel));
      symlinkSync(target, fx.path(checkpointRel));
      const ledger = fx.read(ledgerRel);
      const outsideBefore = snapshotTree(outside);

      let error = '';
      try {
        fx.approve();
      } catch (e) {
        error = String(e);
      }

      expect(error).toMatch(/exited [1-9]/);
      expect(fx.read(ledgerRel)).toBe(ledger);
      expect(lstatSync(fx.path(checkpointRel)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(fx.path(checkpointRel))).toBe(target);
      expect(snapshotTree(outside)).toEqual(outsideBefore);
    } finally {
      fx.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses a symbolic link at the checkpoint directory before appending', () => {
    const fx = draft.clone('ac4-symdir');
    const outside = tempDir('ac4-outside-dir');
    try {
      mkdirSync(join(outside, 'checkpoints'));
      writeFileSync(join(outside, 'checkpoints', `${SPEC}.json`), 'EXTERNAL\n');
      rmSync(fx.path('docs/checkpoints'), { recursive: true });
      symlinkSync(join(outside, 'checkpoints'), fx.path('docs/checkpoints'));
      const ledger = fx.read(ledgerRel);
      const outsideBefore = snapshotTree(outside);

      let error = '';
      try {
        fx.approve();
      } catch (e) {
        error = String(e);
      }

      expect(error).toMatch(/exited [1-9]/);
      expect(fx.read(ledgerRel)).toBe(ledger);
      expect(snapshotTree(outside)).toEqual(outsideBefore);
    } finally {
      fx.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('after an injected replacement failure keeps one verified append, recoverable context and no replay', () => {
    const fx = draft.clone('ac4-fail');
    try {
      const ledgerBefore = fx.ledgerLines();
      const checkpointBefore = fx.read(checkpointRel);
      chmodSync(fx.path('docs/checkpoints'), 0o555);

      let error = '';
      try {
        fx.approve();
      } catch (e) {
        error = String(e);
      } finally {
        chmodSync(fx.path('docs/checkpoints'), 0o755);
      }

      const after = fx.ledgerLines();
      expect(after.length).toBe(ledgerBefore.length + 1);
      expect(after.slice(0, ledgerBefore.length)).toEqual(ledgerBefore);
      const tip = sha256(after.at(-1) ?? '');
      expect(error).toMatch(/exited [1-9]/);
      expect(error).toContain(tip);
      expect(error.toLowerCase()).toContain('checkpoint');
      expect(fx.factory(['ledger', 'verify', SPEC]).status).toBe(0);
      expect(fx.read(checkpointRel)).toBe(checkpointBefore);

      const ctx = fx.context();
      expect(ctx.status).toBe(0);
      expect(ctx.stdout).toBe(line(projectLedger(fx.read(ledgerRel))));
      expect(JSON.parse(ctx.stdout)).toMatchObject({ state: 'approved', tip });
      expect(fx.read(checkpointRel)).toBe(checkpointBefore);

      // The next successful transition refreshes the file; nothing replays the approval.
      fx.startBranch();
      fx.packet();
      const final = fx.ledgerLines();
      expect(final.length).toBe(after.length + 1);
      expect(final.filter((l) => l.includes('"to":"approved"')).length).toBe(1);
      expect(fx.read(checkpointRel)).toBe(line(projectLedger(fx.read(ledgerRel))));
      expect(JSON.parse(fx.read(checkpointRel))).toMatchObject({ state: 'implementing' });
    } finally {
      fx.cleanup();
    }
  });
});
