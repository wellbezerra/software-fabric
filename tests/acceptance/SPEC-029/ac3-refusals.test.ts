import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  drive,
  events,
  fakeLaunchers,
  implementerBlockedByGate,
  ledgerBytes,
  nextPacket,
  openFixture,
  recordingTransport,
  SPEC,
  worktreeOf,
} from './support.ts';

describe('SPEC-029 AC3: class and state refusals', () => {
  afterEach(cleanup);

  it('AC3: next --recover is refused for a budget block, exits 1 with a reason, and leaves the ledger unchanged', async () => {
    // A ceiling below the fake session cost (0.0123 USD) blocks the implementer with failure budget.
    const fx = await openFixture({ budget: '0.01' });
    const blocked = await drive(fx, [SPEC], {
      launcher: fakeLaunchers(fx).launcher,
      transport: recordingTransport(),
    });
    expect(blocked.exitCode).toBe(1);
    const root = worktreeOf(fx);
    expect((await events(root)).at(-1)).toMatchObject({ to: 'blocked', failure: 'budget' });
    const bytes = await ledgerBytes(root);

    for (const args of [
      ['--recover', 'test', '--rail', 'openai'],
      ['--recover', 'implementation'],
    ]) {
      const refused = await nextPacket(fx, args, root);
      expect(refused.code, args.join(' ')).toBe(1);
      expect(refused.stderr.length, args.join(' ')).toBeGreaterThan(0);
      expect(refused.packet).toBeUndefined();
    }
    expect(await ledgerBytes(root)).toEqual(bytes);
  }, 10_000);

  it('AC3: a block classified test refuses --recover implementation with exit 1 and an unchanged ledger', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx, ['--failure', 'test']);
    const bytes = await ledgerBytes(fx.dir);

    const refused = await nextPacket(fx, ['--recover', 'implementation']);
    expect(refused.code).toBe(1);
    expect(refused.stderr.length).toBeGreaterThan(0);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);

  it('AC3: a block from implementing refuses --recover test with exit 1 and an unchanged ledger', async () => {
    const fx = await openFixture();
    await implementerBlockedByGate(fx);
    const bytes = await ledgerBytes(fx.dir);

    const refused = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(refused.code).toBe(1);
    expect(refused.stderr.length).toBeGreaterThan(0);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);

  it('AC3: a spec that is not blocked refuses both recovery classes with exit 1 and an unchanged ledger', async () => {
    const fx = await openFixture();
    const bytes = await ledgerBytes(fx.dir);

    for (const args of [
      ['--recover', 'test', '--rail', 'openai'],
      ['--recover', 'implementation'],
    ]) {
      const refused = await nextPacket(fx, args);
      expect(refused.code, args.join(' ')).toBe(1);
      expect(refused.stderr.length, args.join(' ')).toBeGreaterThan(0);
    }
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);
});
