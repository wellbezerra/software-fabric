import { expect, it } from 'vitest';
import { planStep } from '../../../src/drive/plan.ts';
import type { LedgerEvent } from '../../../src/ledger/index.ts';

const event = (to: LedgerEvent['to']): LedgerEvent => ({
  schema: 'ledger-event.v1',
  ts: '2026-12-18T10:00:00.000Z',
  spec: 'SPEC-048',
  issue: 120,
  from: null,
  to,
  role: 'planner',
  model: 'factory',
  tool: 'factory',
  verdict: null,
  notes: null,
  prev: null,
});

it('stops the implementer before round 3, but never an update', () => {
  expect(planStep(event('implementing'), false, 2)).toMatchObject({ kind: 'stuck' });
  expect(planStep(event('implementing'), false, 2, true)).toEqual({
    kind: 'session',
    role: 'implementer',
  });
  expect(planStep(event('implementing'), false, 1)).toEqual({
    kind: 'session',
    role: 'implementer',
  });
});
