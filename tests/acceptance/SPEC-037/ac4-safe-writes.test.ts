// AC4: a rejected transition and an unsafe checkpoint path change nothing; a failure after the
// append leaves exactly one verified append, the committed tip in the error and recoverable context.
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
  CHECKPOINT,
  canonical,
  LEDGER,
  project,
  Repo,
  SPEC,
  sha256,
  tempDir,
  tree,
} from './support.ts';

let base: Repo;

beforeAll(() => {
  base = Repo.create('ac4');
  base.draft();
}, 20_000);

afterAll(() => base?.cleanup());

describe('AC4: safe writes', () => {
  it('rejected transitions leave the ledger and the checkpoint byte-identical', () => {
    const fx = base.copy('ac4-rejected');
    try {
      const ledger = fx.read(LEDGER);
      const checkpoint = fx.read(CHECKPOINT);
      const challenge = fx.ok(['challenge', SPEC]).stdout.replace(/\n$/, '');
      const forged = `${Buffer.from(challenge).toString('base64url')}.${Buffer.alloc(64, 7).toString('base64url')}`;
      const approve = fx.factory(['approve', SPEC], forged);
      const submit = fx.factory(['submit', SPEC]);
      expect(approve.status).not.toBe(0);
      expect(submit.status).not.toBe(0);
      expect(fx.read(LEDGER)).toBe(ledger);
      expect(fx.read(CHECKPOINT)).toBe(checkpoint);
    } finally {
      fx.cleanup();
    }
  });

  it('a symlinked checkpoint file is refused before the append and its target is untouched', () => {
    const fx = base.copy('ac4-link');
    const outside = tempDir('ac4-outside');
    try {
      const target = join(outside, 'target.json');
      writeFileSync(target, 'OUTSIDE TARGET\n');
      rmSync(fx.path(CHECKPOINT));
      symlinkSync(target, fx.path(CHECKPOINT));
      const ledger = fx.read(LEDGER);
      const outsideBefore = tree(outside);
      const r = fx.tryApprove();
      expect(r.status).not.toBe(0);
      expect(r.stderr.trim().length).toBeGreaterThan(0);
      expect(fx.read(LEDGER)).toBe(ledger);
      expect(lstatSync(fx.path(CHECKPOINT)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(fx.path(CHECKPOINT))).toBe(target);
      expect(tree(outside)).toEqual(outsideBefore);
    } finally {
      fx.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('a symlinked checkpoint directory is refused before the append and its target is untouched', () => {
    const fx = base.copy('ac4-linkdir');
    const outside = tempDir('ac4-outside-dir');
    try {
      mkdirSync(join(outside, 'cps'));
      writeFileSync(join(outside, 'cps', `${SPEC}.json`), 'OUTSIDE\n');
      rmSync(fx.path('docs/checkpoints'), { recursive: true });
      symlinkSync(join(outside, 'cps'), fx.path('docs/checkpoints'));
      const ledger = fx.read(LEDGER);
      const outsideBefore = tree(outside);
      const r = fx.tryApprove();
      expect(r.status).not.toBe(0);
      expect(r.stderr.trim().length).toBeGreaterThan(0);
      expect(fx.read(LEDGER)).toBe(ledger);
      expect(tree(outside)).toEqual(outsideBefore);
    } finally {
      fx.cleanup();
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('a replacement failure after the append keeps one verified append and recoverable context', () => {
    const fx = base.copy('ac4-fail');
    try {
      const before = fx.lines();
      const checkpointBefore = fx.read(CHECKPOINT);
      chmodSync(fx.path('docs/checkpoints'), 0o555);
      let r: ReturnType<Repo['tryApprove']>;
      try {
        r = fx.tryApprove();
      } finally {
        chmodSync(fx.path('docs/checkpoints'), 0o755);
      }
      const after = fx.lines();
      expect(after).toHaveLength(before.length + 1);
      expect(after.slice(0, before.length)).toEqual(before);
      const tip = sha256(after.at(-1) ?? '');
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(tip);
      expect(r.stderr.toLowerCase()).toContain('checkpoint');
      expect(fx.factory(['ledger', 'verify', SPEC]).status).toBe(0);
      expect(fx.read(CHECKPOINT)).toBe(checkpointBefore);

      const ctx = fx.context();
      expect(ctx.status, ctx.stderr).toBe(0);
      expect(ctx.stdout).toBe(canonical(project(fx.read(LEDGER))));
      expect(JSON.parse(ctx.stdout)).toMatchObject({ state: 'approved', tip });
      expect(fx.read(CHECKPOINT)).toBe(checkpointBefore);

      // The next successful transition refreshes the snapshot; the approval is never replayed.
      fx.branch();
      fx.next();
      const final = fx.lines();
      expect(final).toHaveLength(after.length + 1);
      expect(final.slice(0, after.length)).toEqual(after);
      expect(
        final.filter((l) => (JSON.parse(l) as { to?: string }).to === 'approved'),
      ).toHaveLength(1);
      expect(fx.read(CHECKPOINT)).toBe(canonical(project(fx.read(LEDGER))));
    } finally {
      fx.cleanup();
    }
  });
});
