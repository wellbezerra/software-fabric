import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import { verify } from '../../../src/ledger/index.ts';
import { runCommand } from '../../../src/run/index.ts';
import { workflow } from '../../../src/workflow/index.ts';
import { type Fixture, historyTo, makeFixture, record, recorder, root, spec } from './fixture.ts';

const schemas = loadSchemas(join(root, 'schemas'));
const env = { PATH: process.env.PATH };
const block = { to: 'blocked', failure: 'budget', spend_usd: 1.2, ceiling_usd: 1 };
let fx: Fixture;
afterEach(() => fx.cleanup());

type Challenge = Record<string, unknown> & { expires: number };

function blocked(state: 'implementing' | 'validating' | 'reviewing' = 'implementing') {
  fx = makeFixture({ budget: '1' });
  fx.chain([...historyTo(state), state === 'implementing' ? block : { ...block, sha: 'HEAD' }]);
  fx.runs({ 'a-implementer.json': record(1.2) });
}

function challenge(usd = '2'): Challenge {
  const out = fx.cli(['raise-challenge', spec, '--usd', usd]);
  expect(out.status, String(out.stderr)).toBe(0);
  return JSON.parse(String(out.stdout));
}

const encode = (value: Challenge) => JSON.stringify(value);

it('AC5 a signed raise returns to implementing and lets runs start again', async () => {
  fx = makeFixture({ budget: '1' });
  fx.chain(historyTo('implementing'));
  workflow(fx.cwd, schemas, 'next', [spec]);
  const first = recorder(1.2);
  const args = ['implementer', spec, '--tool', 'claude'];
  await runCommand(fx.cwd, schemas, args, { launcher: first.launcher, env });
  await expect(
    runCommand(fx.cwd, schemas, args, { launcher: first.launcher, env }),
  ).rejects.toThrow();

  const offered = challenge('2');
  expect(offered).toMatchObject({
    schema: 'budget.v1',
    spec,
    issue: 12,
    spend_usd: 1.2,
    ceiling_usd: 1,
    raise_usd: 2,
  });
  expect(offered.nonce).toMatch(/^[0-9a-f]{64}$/);
  const lifetime = offered.expires - Math.floor(Date.now() / 1000);
  expect(lifetime).toBeGreaterThan(890);
  expect(lifetime).toBeLessThanOrEqual(900);
  const done = fx.cli(['raise', spec], fx.token(JSON.stringify(offered)));
  expect(done.status, String(done.stderr)).toBe(0);
  expect(JSON.parse(String(done.stdout))).toMatchObject({
    base_usd: 1,
    raises: [2],
    ceiling_usd: 3,
    spend_usd: 1.2,
    remaining_usd: 1.8,
  });
  const events = verify(fx.cwd, spec);
  expect(events.filter((event) => event.raise_usd !== undefined)).toHaveLength(1);
  expect(events.at(-1)).toMatchObject({
    from: 'blocked',
    to: 'implementing',
    raise_usd: 2,
    spend_usd: 1.2,
    ceiling_usd: 1,
  });
  expect(events.at(-1)?.failure).toBeUndefined();

  workflow(fx.cwd, schemas, 'next', [spec]);
  const second = recorder(0.1);
  await runCommand(fx.cwd, schemas, args, { launcher: second.launcher, env });
  expect(second.calls).toHaveLength(1);
});

it.each([
  ['validating', 'validator'],
  ['reviewing', 'pr-reviewer'],
] as const)('AC5 a raise returns to %s', (state, role) => {
  blocked(state);
  const offered = challenge('1');
  const done = fx.cli(['raise', spec], fx.token(encode(offered)));
  expect(done.status, String(done.stderr)).toBe(0);
  expect(verify(fx.cwd, spec).at(-1)).toMatchObject({ from: 'blocked', to: state, raise_usd: 1 });
  expect(workflow(fx.cwd, schemas, 'next', [spec]).data).toMatchObject({ role });
});

it('AC6 refuses a replayed token without writing', () => {
  blocked();
  const token = fx.token(encode(challenge()));
  expect(fx.cli(['raise', spec], token).status).toBe(0);
  const after = fx.ledger();
  const again = fx.cli(['raise', spec], token);
  expect(again.status).toBe(1);
  expect(String(again.stderr)).toContain('already used');
  expect(fx.ledger()).toBe(after);
});

const refusals: [string, (c: Challenge) => Challenge, RegExp][] = [
  ['an expired token', (c) => ({ ...c, expires: Math.floor(Date.now() / 1000) - 5 }), /expired/],
  ['a wrong spec', (c) => ({ ...c, spec: 'SPEC-010' }), /wrong spec/],
  ['a stale tip', (c) => ({ ...c, tip: 'f'.repeat(64) }), /stale/],
  ['a changed spend', (c) => ({ ...c, spend_usd: 0.1 }), /does not match/],
  ['a changed ceiling', (c) => ({ ...c, ceiling_usd: 9 }), /does not match/],
  ['a wrong issue', (c) => ({ ...c, issue: 99 }), /wrong issue/],
  ['a long expiry', (c) => ({ ...c, expires: c.expires + 3600 }), /validity window/],
];

it.each(refusals)('AC6 refuses %s without writing', (_name, change, message) => {
  blocked();
  const before = fx.ledger();
  const out = fx.cli(['raise', spec], fx.token(encode(change(challenge()))));
  expect(out.status).toBe(1);
  expect(String(out.stderr)).toMatch(message);
  expect(fx.ledger()).toBe(before);
});

it('AC6 refuses a wrong key, a malformed token and a disarmed factory', () => {
  blocked();
  const before = fx.ledger();
  const offered = encode(challenge());
  const other = generateKeyPairSync('ed25519').privateKey;
  for (const input of [fx.token(offered, other), 'garbage\n', '']) {
    const out = fx.cli(['raise', spec], input);
    expect(out.status).toBe(1);
    expect(String(out.stderr)).toContain('invalid owner budget raise token');
  }
  const off = fx.cli(['raise', spec], fx.token(offered), {});
  expect(off.status).toBe(0);
  fx.cleanup();
  blocked();
  const tokenText = fx.token(encode(challenge()));
  fx.cleanup();
  fx = makeFixture({ budget: '1' }, 'armed: false\n');
  fx.chain([...historyTo('implementing'), block]);
  const disarmed = fx.cli(['raise', spec], tokenText);
  expect(disarmed.status).toBe(1);
  expect(String(disarmed.stderr)).toContain('disarmed');
  expect(before).toContain('"failure":"budget"');
});

it('AC6 refuses a spec that is not blocked for budget', () => {
  fx = makeFixture({ budget: '1' });
  fx.chain(historyTo('implementing'));
  const before = fx.ledger();
  const ask = fx.cli(['raise-challenge', spec, '--usd', '1']);
  expect(ask.status).toBe(1);
  expect(String(ask.stderr)).toContain('not blocked for budget');
  const forged = {
    schema: 'budget.v1',
    spec,
    issue: 12,
    tip: 'a'.repeat(64),
    spend_usd: 0,
    ceiling_usd: 1,
    raise_usd: 1,
    nonce: 'b'.repeat(64),
    expires: Math.floor(Date.now() / 1000) + 600,
  };
  const out = fx.cli(['raise', spec], fx.token(JSON.stringify(forged)));
  expect(out.status).toBe(1);
  expect(String(out.stderr)).toContain('not blocked for budget');
  expect(fx.ledger()).toBe(before);
});
