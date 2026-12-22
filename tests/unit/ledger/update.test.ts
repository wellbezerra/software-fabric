import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import {
  activeUpdate,
  allowed,
  evidenceProblem,
  type LedgerEvent,
  type Spec,
} from '../../../src/ledger/state.ts';

const spec: Spec = { issue: 1, criteria: ['AC1'], deferred: new Set() };
const [validated, merged, develop] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [
  string,
  string,
  string,
];
const schemas = loadSchemas(fileURLToPath(new URL('../../../schemas/', import.meta.url)));
const ledger = schemas.get('ledger-event.v1');
const update = { develop_sha: develop, files: ['README.md', 'src/a.ts'] };

function event(to: LedgerEvent['to'], extra: Partial<LedgerEvent> = {}): LedgerEvent {
  return {
    schema: 'ledger-event.v1',
    ts: '2026-12-18T10:00:00Z',
    spec: 'SPEC-048',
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

const reviewed = [
  event('draft'),
  event('approved'),
  event('implementing'),
  event('validating', {
    from: 'implementing',
    role: 'implementer',
    sha: validated,
    gate: 'gate:fast',
    exit_code: 0,
    round: 1,
    verdict: 'READY',
    deviations: [],
  }),
  event('reviewing', {
    from: 'validating',
    role: 'validator',
    sha: validated,
    gate: 'gate:full',
    exit_code: 0,
    round: 1,
    verdict: 'VALIDATED',
    criteria: [{ id: 'AC1', status: 'pass' }],
  }),
];
const entry = event('implementing', { from: 'reviewing', sha: validated, update });
const outcome = (extra: Partial<LedgerEvent> = {}) =>
  event('reviewing', {
    from: 'implementing',
    role: 'implementer',
    model: 'sonnet',
    tool: 'claude',
    verdict: 'READY',
    sha: merged,
    gate: 'gate:full',
    exit_code: 0,
    round: 1,
    deviations: [],
    update,
    ...extra,
  });
const withoutGate = (extra: Partial<LedgerEvent>) => {
  const { gate: _gate, exit_code: _exit, ...rest } = outcome(extra);
  return rest;
};
const inUpdate = [...reviewed, entry];
const merges = (base: string, dev: string, candidate: string) =>
  base === validated && dev === develop && candidate === merged;
const problem = (next: LedgerEvent, history = inUpdate, isMerge = merges) =>
  evidenceProblem(next, history, spec, () => true, isMerge);

it('the schema accepts an update entry and its outcomes, and refuses a malformed update', () => {
  expect(ledger?.(entry)).toBe(true);
  expect(ledger?.(outcome())).toBe(true);
  expect(ledger?.(withoutGate({ to: 'blocked', verdict: 'BLOCKED' }))).toBe(true);
  expect(ledger?.({ ...entry, update: { develop_sha: 'x', files: ['a'] } })).toBe(false);
  expect(ledger?.({ ...entry, update: { develop_sha: develop, files: [] } })).toBe(false);
  expect(ledger?.({ ...entry, from: 'validating' })).toBe(false);
  expect(ledger?.({ ...outcome(), round: undefined })).toBe(false);
  expect(problem({ ...outcome(), gate: 'gate:fast' })).toMatch(/runs the full gate/);
});

it('allows an update only from review and an update outcome only from implementing', () => {
  const reviewing = reviewed[4];
  const waiting = event('awaiting_merge', { from: 'reviewing', sha: validated, pr: 7 });
  expect(allowed(reviewing, 'implementing', undefined, false, true)).toBe(true);
  expect(allowed(waiting, 'implementing', undefined, false, true)).toBe(true);
  expect(allowed(waiting, 'implementing')).toBe(false);
  expect(allowed(reviewing, 'implementing')).toBe(true);
  expect(allowed(entry, 'reviewing', undefined, false, true)).toBe(true);
  expect(allowed(entry, 'blocked', undefined, false, true)).toBe(true);
  expect(allowed(entry, 'reviewing')).toBe(false);
  expect(allowed(entry, 'validating', undefined, false, true)).toBe(false);
  expect(allowed(event('validating'), 'implementing', undefined, false, true)).toBe(false);
});

it('finds the update in progress through a budget block and its raise', () => {
  expect(activeUpdate(inUpdate)).toBe(entry);
  const blocked = event('blocked', { from: 'implementing', failure: 'budget' });
  const raised = event('implementing', { from: 'blocked', raise_usd: 1 });
  expect(activeUpdate([...inUpdate, blocked, raised])).toBe(entry);
  expect(activeUpdate(reviewed)).toBeUndefined();
  expect(activeUpdate([...inUpdate, outcome()])).toBeUndefined();
});

it('accepts a valid entry and refuses another role, head or gate', () => {
  expect(problem(entry, reviewed)).toBeUndefined();
  expect(problem({ ...entry, role: 'implementer' }, reviewed)).toMatch(/recorded by the factory/);
  expect(problem({ ...entry, sha: merged }, reviewed)).toMatch(/starts from the reviewed head/);
  expect(problem({ ...entry, gate: 'gate:fast', exit_code: 0 }, reviewed)).toMatch(/reviewed head/);
  const unsorted = { ...entry, update: { develop_sha: develop, files: ['b', 'a'] } };
  expect(problem(unsorted, reviewed)).toMatch(/sorted unique files/);
  expect(problem(entry, reviewed.slice(0, 4))).toBe('invalid transition');
});

it('accepts a green update that merges its head and develop and keeps the round', () => {
  expect(problem(outcome())).toBeUndefined();
  expect(problem(outcome(), inUpdate, () => false)).toMatch(/not a merge of its head and develop/);
  expect(problem(outcome({ round: 2 }))).toMatch(/keeps the last full-gate round/);
  expect(problem(outcome({ role: 'validator' }))).toMatch(/implementer result/);
  expect(problem(outcome({ deviations: [{ path: 'a', reason: 'b' }] }))).toMatch(/no deviations/);
  expect(problem(outcome({ exit_code: 1 }))).toMatch(/green update full gate/);
  expect(problem(outcome({ verdict: 'BLOCKED' }))).toMatch(/green update full gate/);
  const other = { ...update, develop_sha: merged };
  expect(problem(outcome({ update: other }))).toMatch(/does not match the update in progress/);
  expect(problem(outcome(), reviewed)).toBe('invalid transition');
});

it('blocks a red or BLOCKED update, which never enters review', () => {
  expect(problem(outcome({ to: 'blocked', exit_code: 1 }))).toBeUndefined();
  expect(problem(outcome({ to: 'blocked' }))).toMatch(/green update full gate/);
  const base = withoutGate({ to: 'blocked', verdict: 'BLOCKED', sha: validated });
  expect(problem(base)).toBeUndefined();
  expect(problem({ ...base, sha: merged })).toMatch(/where it started/);
  expect(problem({ ...base, verdict: 'READY' })).toMatch(/where it started/);
  expect(problem({ ...base, gate: 'gate:full' })).toMatch(/together/);
});

it('still needs CHANGES_REQUESTED to leave review without an update', () => {
  const reviewing = reviewed[4];
  const plain = event('implementing', { from: 'reviewing', sha: validated });
  expect(allowed(reviewing, 'implementing')).toBe(true);
  expect(evidenceProblem(plain, reviewed, spec, () => true)).toBe('review findings required');
  expect(
    evidenceProblem({ ...plain, verdict: 'CHANGES_REQUESTED' }, reviewed, spec, () => true),
  ).toBeUndefined();
});
