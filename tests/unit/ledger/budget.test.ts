import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import {
  allowed,
  evidenceProblem,
  type LedgerEvent,
  type Spec,
} from '../../../src/ledger/state.ts';

const spec: Spec = { issue: 1, criteria: ['AC1'], deferred: new Set() };
const sha = 'a'.repeat(40);
const schema = loadSchemas(fileURLToPath(new URL('../../../schemas/', import.meta.url))).get(
  'ledger-event.v1',
);

function event(to: LedgerEvent['to'], extra: Partial<LedgerEvent> = {}): LedgerEvent {
  return {
    schema: 'ledger-event.v1',
    ts: '2026-12-18T10:00:00Z',
    spec: 'SPEC-015',
    issue: 1,
    from: null,
    to,
    role: 'planner',
    model: 'factory',
    tool: 'factory',
    verdict: null,
    notes: null,
    prev: null,
    ...extra,
  };
}

const gated = (to: LedgerEvent['to'], extra: Partial<LedgerEvent> = {}) =>
  event(to, { sha, gate: 'gate:fast', exit_code: 0, ...extra });
const blockExtra = { failure: 'budget', spend_usd: 6, ceiling_usd: 5 } as const;
const raiseExtra = { raise_usd: 3, spend_usd: 6, ceiling_usd: 5 } as const;

const histories = {
  implementing: [event('draft'), event('approved'), event('implementing')],
  validating: [
    event('draft'),
    event('approved'),
    event('implementing'),
    gated('validating', { round: 1, verdict: 'READY', deviations: [] }),
  ],
  reviewing: [
    event('draft'),
    event('approved'),
    event('implementing'),
    gated('validating', { round: 1, verdict: 'READY', deviations: [] }),
    gated('reviewing', {
      gate: 'gate:full',
      round: 1,
      verdict: 'VALIDATED',
      criteria: [{ id: 'AC1', status: 'pass' }],
    }),
  ],
};
const accepts = () => true;

it.each(Object.entries(histories))(
  'AC7 accepts a budget block and its raise from %s',
  (state, events) => {
    const blocked = event('blocked', { from: state as LedgerEvent['to'], sha, ...blockExtra });
    expect(evidenceProblem(blocked, events, spec, accepts)).toBeUndefined();
    expect(schema?.(blocked), JSON.stringify(schema?.errors)).toBe(true);
    const resumed = event(state as LedgerEvent['to'], { from: 'blocked', sha, ...raiseExtra });
    expect(evidenceProblem(resumed, [...events, blocked], spec, accepts)).toBeUndefined();
    expect(schema?.(resumed), JSON.stringify(schema?.errors)).toBe(true);
  },
);

it('AC7 rejects a budget block from another state', () => {
  for (const state of ['draft', 'approved', 'awaiting_merge', 'merged'] as const) {
    const history = [event(state)];
    expect(evidenceProblem(event('blocked', blockExtra), history, spec, accepts)).toBe(
      'invalid transition',
    );
  }
  expect(allowed(undefined, 'blocked', 'budget')).toBe(false);
});

it('allows a budget block during a recovery session on a non-budget block, never twice', () => {
  expect(allowed(event('blocked', { failure: 'test' }), 'blocked', 'budget')).toBe(true);
  expect(allowed(event('blocked', { failure: 'budget' }), 'blocked', 'budget')).toBe(false);
});

it('AC7 rejects a raise without a budget block', () => {
  const plain = [...histories.implementing, gated('blocked', { exit_code: 1 })];
  expect(evidenceProblem(event('implementing', raiseExtra), plain, spec, accepts)).toBe(
    'invalid transition',
  );
  expect(
    evidenceProblem(event('validating', raiseExtra), histories.implementing, spec, accepts),
  ).toBe('invalid transition');
});

it('AC7 rejects a return to a state other than the blocked-from state', () => {
  const blocked = [...histories.validating, event('blocked', blockExtra)];
  for (const to of ['implementing', 'reviewing', 'approved'] as const)
    expect(evidenceProblem(event(to, raiseExtra), blocked, spec, accepts)).toBe(
      'invalid transition',
    );
  const plain = event('validating', { round: 1, sha, validatorAssignment: 'x' });
  expect(evidenceProblem(plain, blocked, spec, accepts)).toBe('invalid transition');
});

it('AC7 rejects malformed budget evidence', () => {
  const blocked = [...histories.implementing, event('blocked', blockExtra)];
  const below = event('blocked', { failure: 'budget', spend_usd: 1, ceiling_usd: 5 });
  expect(evidenceProblem(below, histories.implementing, spec, accepts)).toMatch(/at the ceiling/);
  const bare = event('blocked', { failure: 'budget' });
  expect(evidenceProblem(bare, histories.implementing, spec, accepts)).toMatch(/spend and ceiling/);
  const mixed = event('implementing', { ...raiseExtra, failure: 'budget' });
  expect(evidenceProblem(mixed, blocked, spec, accepts)).toBeDefined();
  const gatedBlock = gated('blocked', blockExtra);
  expect(evidenceProblem(gatedBlock, histories.implementing, spec, accepts)).toMatch(/no gate/);
  expect(schema?.(event('blocked', { from: 'approved', failure: 'budget' }))).toBe(false);
  expect(schema?.(event('implementing', { from: 'blocked', raise_usd: -1 }))).toBe(false);
});
