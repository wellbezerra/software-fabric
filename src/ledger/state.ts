export type LedgerState =
  | 'draft'
  | 'approved'
  | 'implementing'
  | 'validating'
  | 'reviewing'
  | 'awaiting_merge'
  | 'merged'
  | 'blocked';

type Failure = 'implementation' | 'test' | 'budget';
export interface Criterion {
  id: string;
  status: 'pass' | 'fail' | 'deferred';
}

export interface LedgerEvent {
  schema: 'ledger-event.v1';
  ts: string;
  spec: string;
  issue: number;
  from: LedgerState | null;
  to: LedgerState;
  role: string;
  model: string;
  tool: string;
  verdict: string | null;
  notes: string | null;
  prev: string | null;
  sha?: string;
  scope_sha256?: string;
  gate?: 'gate:fast' | 'gate:full';
  exit_code?: number;
  deviations?: { path: string; reason: string }[];
  criteria?: Criterion[];
  round?: number;
  failure?: Failure;
  validatorAssignment?: string;
  pr?: number;
  merge_sha?: string;
  /** Measured spend in USD, on budget block and raise events. */
  spend_usd?: number;
  /** The ceiling in USD in force when the budget event was recorded. */
  ceiling_usd?: number;
  /** The owner raise in USD; present only on the event that resumes a budget block. */
  raise_usd?: number;
}

export interface TransitionRequest {
  spec: string;
  issue: number;
  prev: string | null;
  to: LedgerState;
  result?: unknown;
  round?: number;
  failure?: Failure;
  /** Budget evidence. Set by the factory only: a block (failure budget) or a raise. */
  budget?: { spend: number; ceiling: number; raise?: number };
  internal?: boolean;
  validatorAssignment?: string;
  delivery?: { pr: number; sha: string; mergeSha: string };
  /** Factory evidence for reopening an approved spec after required CI failed. */
  reopen?: { pr: number; sha: string };
}

export interface Spec {
  issue: number;
  criteria: string[];
  deferred: Set<string>;
}

export function complete(criteria: Criterion[], spec: Spec): boolean {
  return (
    criteria.length === spec.criteria.length &&
    spec.criteria.every((id) => criteria.filter((item) => item.id === id).length === 1) &&
    criteria.every(
      (item) =>
        item.status === 'pass' || (item.status === 'deferred' && spec.deferred.has(item.id)),
    )
  );
}

export function history(events: LedgerEvent[]) {
  const last = events.at(-1);
  const validation = events.findLast(
    (event) => event.to === 'validating' && event.raise_usd === undefined,
  );
  const full = events.findLast((event) => event.gate === 'gate:full');
  return { last, validation, full, round: (full?.round ?? 0) + 1 };
}

export function allowed(
  last: LedgerEvent | undefined,
  to: LedgerState,
  failure?: Failure,
  raise = false,
) {
  if (raise) return last?.to === 'blocked' && last.failure === 'budget' && to === last.from;
  if (failure === 'budget') {
    // A recovery session runs while the spec is still blocked on its test failure.
    if (last?.to === 'blocked') return to === 'blocked' && last.failure !== 'budget';
    return to === 'blocked' && ['implementing', 'validating', 'reviewing'].includes(last?.to ?? '');
  }
  switch (last?.to) {
    case undefined:
      return to === 'draft';
    case 'draft':
      return to === 'approved';
    case 'approved':
      return to === 'implementing';
    case 'implementing':
      return to === 'validating' || to === 'blocked';
    case 'validating':
      return to === 'reviewing' || to === 'blocked';
    case 'reviewing':
      return to === 'awaiting_merge' || to === 'implementing';
    case 'awaiting_merge':
      return to === 'merged' || (to === 'blocked' && failure === 'test');
    case 'blocked':
      if (last.failure === 'budget') return false;
      if (last.from === 'implementing') return to === 'implementing' && failure === undefined;
      if (last.failure && failure !== last.failure) return false;
      return (
        (failure === 'test' && to === 'validating') ||
        (failure === 'implementation' && to === 'implementing')
      );
    default:
      return false;
  }
}

export function evidenceProblem(
  event: LedgerEvent,
  events: LedgerEvent[],
  spec: Spec,
  acceptsValidationHead: (base: string, candidate: string) => boolean,
): string | undefined {
  const { last, validation, full, round } = history(events);
  const raise = event.raise_usd !== undefined;
  if (!allowed(last, event.to, event.failure, raise)) return 'invalid transition';
  if (raise || event.failure === 'budget') return budgetProblem(event, raise);
  if (event.from === 'implementing') {
    if (event.gate !== 'gate:fast') return 'missing fast gate evidence';
    if (
      event.to === 'validating' &&
      (event.exit_code !== 0 || event.verdict !== 'READY' || !event.deviations)
    ) {
      return 'incomplete READY evidence';
    }
    if (event.to === 'validating' && full?.to === 'blocked' && event.sha === full.sha) {
      return 'implementation correction must change HEAD';
    }
    if (event.to === 'blocked' && event.exit_code === 0 && event.verdict === 'READY')
      return 'successful READY must enter validating';
  }
  if (event.from === 'validating') {
    if (
      event.gate !== 'gate:full' ||
      event.round !== validation?.round ||
      !event.sha ||
      !validation?.sha ||
      !acceptsValidationHead(validation.sha, event.sha)
    ) {
      return 'invalid full gate evidence for validation round';
    }
    const passed =
      event.exit_code === 0 &&
      event.verdict === 'VALIDATED' &&
      complete(event.criteria ?? [], spec);
    if (passed !== (event.to === 'reviewing'))
      return 'review requires complete first-run validation';
  }
  if (event.from === 'awaiting_merge' && event.to === 'blocked') {
    if (event.sha !== last?.sha || event.pr !== last?.pr || event.failure !== 'test')
      return 'CI recovery must bind the approved pull request and head';
  }
  if (event.to === 'validating') {
    if (event.round !== round) return 'incorrect validation round';
    if (
      event.from === 'blocked' &&
      (!event.validatorAssignment ||
        event.validatorAssignment === validation?.validatorAssignment ||
        event.sha === last?.sha)
    ) {
      return 'test correction requires changed HEAD and fresh validator assignment';
    }
  }
  if ((event.from === 'reviewing' || event.to === 'merged') && event.sha !== full?.sha) {
    return 'review and merge require the validated HEAD';
  }
  if (
    event.to === 'merged' &&
    (event.pr !== last?.pr || (event.pr !== undefined && !event.merge_sha))
  )
    return 'merge evidence does not match the reviewed pull request';
  if (event.to === 'awaiting_merge' && event.verdict !== 'APPROVED')
    return 'review approval required';
  if (
    event.from === 'reviewing' &&
    event.to === 'implementing' &&
    event.verdict !== 'CHANGES_REQUESTED'
  )
    return 'review findings required';
}

function budgetProblem(event: LedgerEvent, raise: boolean): string | undefined {
  if (raise && event.failure !== undefined) return 'a raise cannot carry a failure';
  if (event.gate !== undefined || event.exit_code !== undefined || event.criteria)
    return 'budget events carry no gate evidence';
  const { spend_usd: spend, ceiling_usd: ceiling, raise_usd: amount } = event;
  if (typeof spend !== 'number' || typeof ceiling !== 'number' || spend < 0 || ceiling <= 0)
    return 'budget event requires spend and ceiling';
  if (raise && !(typeof amount === 'number' && amount > 0)) return 'raise must be positive';
  if (!raise && spend < ceiling) return 'budget block requires spend at the ceiling';
}
