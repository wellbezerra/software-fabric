import { expect, it } from 'vitest';
import type { LedgerEvent } from '../../../src/ledger/index.ts';
import { recoveryProblem, roleFor } from '../../../src/workflow/assignment.ts';

const blocked = (extra: Partial<LedgerEvent> = {}): LedgerEvent => ({
  schema: 'ledger-event.v1',
  ts: '2026-12-18T10:00:00.000Z',
  spec: 'SPEC-029',
  issue: 96,
  from: 'validating',
  to: 'blocked',
  role: 'validator',
  model: 'm',
  tool: 't',
  verdict: null,
  notes: null,
  prev: null,
  ...extra,
});

it('accepts either class for an unclassified validation block', () => {
  expect(recoveryProblem(blocked(), 'test')).toBeUndefined();
  expect(recoveryProblem(blocked(), 'implementation')).toBeUndefined();
});

it('accepts only the class a block was classified as', () => {
  expect(recoveryProblem(blocked({ failure: 'test' }), 'test')).toBeUndefined();
  expect(recoveryProblem(blocked({ failure: 'test' }), 'implementation')).toContain('blocked as');
  expect(recoveryProblem(blocked({ failure: 'implementation' }), 'test')).toContain('blocked as');
});

it('accepts only an implementation recovery for a block from implementing', () => {
  const event = blocked({ from: 'implementing' });
  expect(recoveryProblem(event, 'implementation')).toBeUndefined();
  expect(recoveryProblem(event, 'test')).toContain('blocked from implementing');
});

it('refuses a budget block and any other state', () => {
  expect(recoveryProblem(blocked({ failure: 'budget' }), 'test')).toContain('budget');
  expect(recoveryProblem(blocked({ to: 'validating' }), 'test')).toContain('requires a blocked');
});

it('maps a recovery class to its role and still refuses blocked without one', () => {
  expect(roleFor(blocked(), 'test')).toBe('validator');
  expect(roleFor(blocked(), 'implementation')).toBe('implementer');
  expect(() => roleFor(blocked())).toThrow('cannot assign work in blocked');
});
