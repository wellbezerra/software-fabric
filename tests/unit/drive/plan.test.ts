import { expect, it } from 'vitest';
import { blockedMessage, parseDriveArgs, planStep } from '../../../src/drive/plan.ts';
import type { LedgerEvent } from '../../../src/ledger/index.ts';

const event = (to: LedgerEvent['to'], extra: Partial<LedgerEvent> = {}): LedgerEvent => ({
  schema: 'ledger-event.v1',
  ts: '2026-12-18T10:00:00.000Z',
  spec: 'SPEC-009',
  issue: 12,
  from: null,
  to,
  role: 'planner',
  model: 'factory',
  tool: 'factory',
  verdict: null,
  notes: null,
  prev: null,
  ...extra,
});

it('parses the spec id and the rail options', () => {
  const parsed = parseDriveArgs([
    'SPEC-009',
    '--rail',
    'validator=openai',
    '--rail',
    'pr-reviewer=claude',
  ]);
  expect(parsed.id).toBe('SPEC-009');
  expect([...parsed.rails]).toEqual([
    ['validator', 'openai'],
    ['pr-reviewer', 'claude'],
  ]);
});

it('names the usage problem with exit code 2', () => {
  for (const [args, text] of [
    [[], 'expected SPEC-NNN'],
    [['009'], 'expected SPEC-NNN'],
    [['SPEC-009', '--rail'], 'needs'],
    [['SPEC-009', '--rail', 'x'], 'malformed'],
    [['SPEC-009', '--rail', 'a=b=c'], 'malformed'],
    [['SPEC-009', '--rail', 'planner=claude'], 'unknown role'],
    [['SPEC-009', '--rail', 'validator=codex'], 'unknown rail'],
    [['SPEC-009', '--rail', 'validator=claude', '--rail', 'validator=claude'], 'twice'],
    [['SPEC-009', '--other', 'x'], 'unknown option'],
  ] as const) {
    expect(() => parseDriveArgs([...args])).toThrowError(text);
    try {
      parseDriveArgs([...args]);
    } catch (error) {
      expect((error as { exitCode: number }).exitCode).toBe(2);
    }
  }
});

it('picks the step from the ledger state', () => {
  expect(planStep(event('draft'), false)).toEqual({ kind: 'owner-gate' });
  expect(planStep(event('approved'), false)).toEqual({ kind: 'session', role: 'implementer' });
  expect(planStep(event('implementing'), false)).toEqual({ kind: 'session', role: 'implementer' });
  expect(planStep(event('validating', { round: 1 }), false)).toEqual({
    kind: 'session',
    role: 'validator',
  });
  expect(planStep(event('reviewing'), false)).toEqual({ kind: 'publish' });
  expect(planStep(event('reviewing'), true)).toEqual({ kind: 'session', role: 'pr-reviewer' });
  expect(planStep(event('awaiting_merge'), false)).toEqual({ kind: 'merge' });
  expect(planStep(event('merged'), false)).toEqual({ kind: 'done' });
});

it('does not start a third validation round', () => {
  expect(planStep(event('validating', { round: 2 }), false).kind).toBe('session');
  expect(planStep(event('validating', { round: 3 }), false)).toMatchObject({ kind: 'stuck' });
});

it('does not start work that can only reach the third round', () => {
  expect(planStep(event('implementing'), false, 1)).toEqual({
    kind: 'session',
    role: 'implementer',
  });
  expect(planStep(event('implementing'), false, 2)).toMatchObject({ kind: 'stuck' });
  expect(planStep(event('approved'), false, 0).kind).toBe('session');
});

it('names each blocked failure', () => {
  const blocked = (failure?: LedgerEvent['failure']) =>
    planStep(event('blocked', failure ? { failure } : { from: 'implementing' }), false);
  expect(blocked('budget')).toMatchObject({
    kind: 'blocked',
    message: expect.stringContaining('budget'),
  });
  expect(blocked('test')).toMatchObject({ message: expect.stringContaining('test-bug') });
  expect(blocked('implementation')).toMatchObject({
    message: expect.stringContaining('implementation-bug'),
  });
  expect(
    blockedMessage(event('blocked', { from: 'validating', notes: 'two criteria failed' })),
  ).toContain('two criteria failed');
});

it('parses --recover and refuses an unknown class, a missing value or a repeat', () => {
  expect(parseDriveArgs(['SPEC-009', '--recover', 'test']).recover).toBe('test');
  expect(parseDriveArgs(['SPEC-009']).recover).toBeUndefined();
  for (const args of [
    ['SPEC-009', '--recover'],
    ['SPEC-009', '--recover', 'nope'],
    ['SPEC-009', '--recover', 'test', '--recover', 'implementation'],
  ])
    expect(() => parseDriveArgs(args)).toThrow(expect.objectContaining({ exitCode: 2 }));
});

it('parses --escalate only with --recover test', () => {
  expect(parseDriveArgs(['SPEC-033', '--recover', 'test', '--escalate']).escalate).toBe(true);
  expect(parseDriveArgs(['SPEC-033', '--escalate', '--recover', 'test']).escalate).toBe(true);
  expect(parseDriveArgs(['SPEC-033', '--recover', 'test']).escalate).toBeUndefined();
  for (const args of [
    ['SPEC-033', '--escalate'],
    ['SPEC-033', '--recover', 'implementation', '--escalate'],
  ])
    expect(() => parseDriveArgs(args)).toThrowError('--escalate requires --recover test');
});
