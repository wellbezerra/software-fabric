import { afterEach, describe, expect, it } from 'vitest';
import {
  awaitingMerge,
  cleanup,
  commitFiles,
  drive,
  ledgerBytes,
  readLedger,
  SPEC,
  sessions,
  worktreeOf,
} from './support.ts';

/** True when the ledger bytes start with the round-one prefix: no earlier record or cost was lost. */
async function keepsPrefix(wt: string, prefix: Buffer): Promise<boolean> {
  const bytes = await ledgerBytes(wt);
  return bytes.length >= prefix.length && bytes.subarray(0, prefix.length).equals(prefix);
}

describe('SPEC-041 AC4: preserve recovery limits', () => {
  afterEach(cleanup);

  it('AC4: a recovery that exceeds the budget blocks on budget, keeps prior spend and never merges', async () => {
    const ctx = await awaitingMerge({ budget: '1' });
    const recovery = sessions(ctx.fx, { validator: { cost: 5 } });
    const run = await drive(ctx.fx, [SPEC, '--recover', 'test', '--rail', 'validator=openai'], {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(`${run.stderr} ${run.error ?? ''}`).toMatch(/budget/i);
    expect(recovery.calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
    expect(ctx.github.merges).toHaveLength(0);
    const wt = worktreeOf(ctx.fx);
    expect(await keepsPrefix(wt, ctx.prefix)).toBe(true);
    const ledger = await readLedger(wt);
    expect(ledger.at(-1)).toMatchObject({ to: 'blocked', failure: 'budget' });
  }, 10_000);

  it("AC4: a recovery on round one's validator model (claude-haiku-5-5) is refused: no session on that model and no merge", async () => {
    const ctx = await awaitingMerge();
    const recovery = sessions(ctx.fx);
    const run = await drive(ctx.fx, [SPEC, '--recover', 'test'], {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(recovery.calls.filter((c) => c.role === 'validator')).toHaveLength(0);
    expect(ctx.github.merges).toHaveLength(0);
    expect(await keepsPrefix(worktreeOf(ctx.fx), ctx.prefix)).toBe(true);
    const ledger = await readLedger(worktreeOf(ctx.fx));
    expect(ledger.some((e) => e.to === 'merged')).toBe(false);
  }, 10_000);

  it('AC4: a recovery validator that changes product code is refused and never reaches merge', async () => {
    const ctx = await awaitingMerge();
    const recovery = sessions(ctx.fx, {}, async (role) => {
      if (role !== 'validator') return;
      await commitFiles(
        worktreeOf(ctx.fx),
        { 'src/product.ts': 'export const changed = true;\n' },
        'fix: change product code during test recovery',
      );
    });
    const run = await drive(ctx.fx, [SPEC, '--recover', 'test', '--rail', 'validator=openai'], {
      launcher: recovery.launcher,
      transport: ctx.github.transport,
    });

    expect(run.exitCode).not.toBe(0);
    expect(recovery.calls.some((c) => c.role === 'pr-reviewer')).toBe(false);
    expect(ctx.github.log.filter((name) => name === 'merge')).toHaveLength(0);
    expect(ctx.github.merges).toHaveLength(0);
    expect(await keepsPrefix(worktreeOf(ctx.fx), ctx.prefix)).toBe(true);
    const ledger = await readLedger(worktreeOf(ctx.fx));
    expect(ledger.some((e) => e.to === 'merged')).toBe(false);
  }, 10_000);

  it('AC4: repeated rejected recoveries stop at the existing limits: a later attempt starts no session and nothing merges', async () => {
    const ctx = await awaitingMerge();
    const rails = ['openai', 'claude', 'openai', 'claude', 'openai', 'claude'];
    let refused = false;
    let sessionsRun = 0;
    for (const rail of rails) {
      const attempt = sessions(ctx.fx, { validator: { body: { verdict: 'REJECTED' } } });
      const run = await drive(ctx.fx, [SPEC, '--recover', 'test', '--rail', `validator=${rail}`], {
        launcher: attempt.launcher,
        transport: ctx.github.transport,
      });
      expect(run.exitCode).not.toBe(0);
      sessionsRun += attempt.calls.length;
      if (attempt.calls.length === 0) {
        refused = true;
        break;
      }
    }
    expect(refused).toBe(true);
    expect(sessionsRun).toBeLessThan(rails.length);
    expect(ctx.github.merges).toHaveLength(0);
    expect(await keepsPrefix(worktreeOf(ctx.fx), ctx.prefix)).toBe(true);
  }, 10_000);
});
