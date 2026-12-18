import { generateKeyPairSync } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  armed,
  assign,
  attempt,
  blockedFixture,
  budget,
  cleanup,
  cli,
  type Fixture,
  fakeLauncher,
  fixture,
  LEDGER,
  ledgerBytes,
  ledgerEvents,
  raiseBy,
  recordName,
  runBody,
  runFileCount,
  SPEC,
  signed,
  writeRecord,
} from './support.ts';

/** A challenge the owner would sign for the blocked spec, with its fields overridden by `patch`. */
async function challengeWith(fx: Fixture, patch: Record<string, unknown>) {
  const out = await cli(fx, ['raise-challenge', SPEC, '--usd', '2']);
  expect(out.code).toBe(0);
  return { raw: out.stdout, data: { ...(JSON.parse(out.stdout) as object), ...patch } };
}

async function blockedRaiseFixture(): Promise<Fixture> {
  const { fx } = await blockedFixture(1, 2);
  return fx;
}

describe('SPEC-015 budget: blocking, raising and ledger rules', () => {
  afterEach(cleanup);

  it('AC3: refuses a session when recorded spend already reaches the ceiling', async () => {
    const fx = await fixture('armed: true\nbudgets:\n  factory:\n    low: 1\n');
    const packet = await armed(fx);
    await writeRecord(fx, recordName('implementer', 'efgh'), runBody('implementer', 1));
    const before = await runFileCount(fx);
    const { calls, launcher } = fakeLauncher(fx, packet, 0);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(calls).toHaveLength(0);
    expect(outcome.refused || outcome.exitCode === 1).toBe(true);
    expect(outcome.diagnostic).toMatch(/spend/i);
    expect(outcome.diagnostic).toMatch(/ceiling/i);
    expect(await runFileCount(fx)).toBe(before);
    const out = await cli(fx, ['run', 'implementer', SPEC, '--tool', 'claude']);
    expect(out.code).toBe(1);
    expect(out.stderr).toMatch(/spend/i);
    expect(out.stderr).toMatch(/ceiling/i);
  }, 10_000);

  it('AC4: blocks the spec after a session that reaches the ceiling from implementing', async () => {
    const { fx, calls, outcome } = await blockedFixture(1, 2);
    expect(calls).toHaveLength(1);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.blocked).toBe(true);
    const blocks = (await ledgerEvents(fx)).filter((event) => event.to === 'blocked');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      spec: SPEC,
      from: 'implementing',
      to: 'blocked',
      failure: 'budget',
      spend_usd: 2,
      ceiling_usd: 1,
    });
    expect((await cli(fx, ['ledger', 'verify', SPEC])).code).toBe(0);
  }, 10_000);

  it('AC5: a signed raise returns the spec to implementing and runs start again', async () => {
    const fx = await blockedRaiseFixture();
    const before = (await ledgerEvents(fx)).length;
    const raised = await raiseBy(fx, 2);
    expect(raised.code).toBe(0);
    const events = await ledgerEvents(fx);
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({
      spec: SPEC,
      from: 'blocked',
      to: 'implementing',
      raise_usd: 2,
      spend_usd: 2,
      ceiling_usd: 1,
    });
    expect(JSON.parse((await budget(fx)).stdout)).toMatchObject({
      raises: [2],
      raised_usd: 2,
      ceiling_usd: 3,
    });
    expect((await cli(fx, ['ledger', 'verify', SPEC])).code).toBe(0);
    const packet = await assign(fx);
    const { calls, launcher } = fakeLauncher(fx, packet, 0.5);
    const outcome = await attempt(fx, ['implementer', SPEC, '--tool', 'claude'], launcher);
    expect(outcome.refused).toBe(false);
    expect(outcome.exitCode).toBe(0);
    expect(calls).toHaveLength(1);
  }, 10_000);

  it('AC6: refuses an expired token without writing the ledger', async () => {
    const fx = await blockedRaiseFixture();
    const before = await ledgerBytes(fx);
    const expired = await challengeWith(fx, { expires: Math.floor(Date.now() / 1000) - 60 });
    const out = await cli(fx, ['raise', SPEC], {
      input: `${signed(JSON.stringify(expired.data), fx.privateKey)}\n`,
    });
    expect(out.code).toBe(1);
    expect(out.stderr.length).toBeGreaterThan(0);
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC6: refuses a replayed token and leaves the ledger as the first raise wrote it', async () => {
    const fx = await blockedRaiseFixture();
    const challenge = await cli(fx, ['raise-challenge', SPEC, '--usd', '2']);
    const token = `${signed(challenge.stdout, fx.privateKey)}\n`;
    expect((await cli(fx, ['raise', SPEC], { input: token })).code).toBe(0);
    const before = await ledgerBytes(fx);
    const replay = await cli(fx, ['raise', SPEC], { input: token });
    expect(replay.code).toBe(1);
    expect(replay.stderr.length).toBeGreaterThan(0);
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC6: refuses a token signed by a different key', async () => {
    const fx = await blockedRaiseFixture();
    const before = await ledgerBytes(fx);
    const challenge = await cli(fx, ['raise-challenge', SPEC, '--usd', '2']);
    const other = generateKeyPairSync('ed25519').privateKey;
    const out = await cli(fx, ['raise', SPEC], {
      input: `${signed(challenge.stdout, other)}\n`,
    });
    expect(out.code).toBe(1);
    expect(out.stderr.length).toBeGreaterThan(0);
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC6: refuses a token whose spec is not this spec', async () => {
    const fx = await blockedRaiseFixture();
    const before = await ledgerBytes(fx);
    const wrong = await challengeWith(fx, { spec: 'SPEC-016' });
    const out = await cli(fx, ['raise', SPEC], {
      input: `${signed(JSON.stringify(wrong.data), fx.privateKey)}\n`,
    });
    expect(out.code).toBe(1);
    expect(out.stderr.length).toBeGreaterThan(0);
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC6: refuses a token bound to a stale ledger tip', async () => {
    const fx = await blockedRaiseFixture();
    const before = await ledgerBytes(fx);
    const block = (await ledgerEvents(fx)).find((event) => event.to === 'blocked');
    const stale = await challengeWith(fx, { tip: String(block?.prev) });
    const out = await cli(fx, ['raise', SPEC], {
      input: `${signed(JSON.stringify(stale.data), fx.privateKey)}\n`,
    });
    expect(out.code).toBe(1);
    expect(out.stderr.length).toBeGreaterThan(0);
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC6: refuses a raise when the spec is not blocked for budget', async () => {
    const fx = await fixture();
    await armed(fx);
    const before = await ledgerBytes(fx);
    const challenge = await cli(fx, ['raise-challenge', SPEC, '--usd', '2']);
    if (challenge.code === 0) {
      const out = await cli(fx, ['raise', SPEC], {
        input: `${signed(challenge.stdout, fx.privateKey)}\n`,
      });
      expect(out.code).toBe(1);
      expect(out.stderr.length).toBeGreaterThan(0);
    } else {
      expect(challenge.code).toBe(1);
      expect(challenge.stderr.length).toBeGreaterThan(0);
    }
    expect((await ledgerBytes(fx)).equals(before)).toBe(true);
  }, 10_000);

  it('AC7: a verified history with one block and one raise passes, and a raise to another state is rejected', async () => {
    const fx = await blockedRaiseFixture();
    expect((await raiseBy(fx, 2)).code).toBe(0);
    expect((await cli(fx, ['ledger', 'verify', SPEC])).code).toBe(0);
    const text = await readFile(join(fx.dir, LEDGER), 'utf8');
    const lines = text.split('\n').filter((line) => line.length > 0);
    const last = lines.at(-1) ?? '';
    const mutated = last.replace('"to":"implementing"', '"to":"reviewing"');
    expect(mutated).not.toBe(last);
    lines[lines.length - 1] = mutated;
    await writeFile(join(fx.dir, LEDGER), `${lines.join('\n')}\n`);
    expect((await cli(fx, ['ledger', 'verify', SPEC])).code).not.toBe(0);
  }, 10_000);
});
