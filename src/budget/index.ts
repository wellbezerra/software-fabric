import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ownerKey } from '../approval/index.ts';
import { lifetime, readToken, unixSeconds, verifyRaiseToken } from '../approval/token.ts';
import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError, type LedgerEvent, transition, verifyHistory } from '../ledger/index.ts';
import { parseFrontMatter } from '../specs/index.ts';
import { snapshot } from '../workflow/index.ts';
import { armed, exists, readSpec } from '../workflow/repository.ts';
import { readUnmeasuredRunUsd } from './prices.ts';
import {
  type BudgetChallenge,
  type BudgetReport,
  DEFAULT_CEILINGS,
  type SpecKind,
  type SpecRisk,
} from './types.ts';

export { costUsd, readPrices, readUnmeasuredRunUsd } from './prices.ts';
export type * from './types.ts';
export { DEFAULT_CEILINGS } from './types.ts';

const ID = /^SPEC-\d{3}$/;

const usd = (value: number) => Math.round(value * 1e6) / 1e6;

function usage(message: string): LedgerError {
  return new LedgerError(message, 2);
}

function specId(value: string | undefined): string {
  if (!value || !ID.test(value)) throw usage('expected SPEC-NNN');
  return value;
}

function baseCeiling(root: string, schemas: SchemaSet, id: string) {
  const text = readSpec(root, schemas, id).text;
  const fm = parseFrontMatter(text.split(/\r?\n/));
  if (!fm.ok) throw new LedgerError(`${id}: invalid front matter`);
  const { kind, risk, budget } = fm.value.data as {
    kind: SpecKind;
    risk: SpecRisk;
    budget: unknown;
  };
  if (typeof budget === 'number') return { kind, risk, base: budget };
  let configured: unknown;
  try {
    const doc = parse(readFileSync(join(root, 'factory.yaml'), 'utf8')) as {
      budgets?: Record<string, Record<string, unknown> | undefined>;
    } | null;
    const budgets = doc?.budgets;
    if (budgets !== undefined && (budgets === null || typeof budgets !== 'object'))
      throw new Error('budgets must be a mapping');
    configured = budgets?.[kind]?.[risk];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new LedgerError('factory.yaml: cannot read budgets');
  }
  if (configured === undefined) return { kind, risk, base: DEFAULT_CEILINGS[kind][risk] };
  if (typeof configured !== 'number' || !Number.isFinite(configured) || configured <= 0)
    throw new LedgerError(`factory.yaml: budgets.${kind}.${risk} must be a positive number`);
  return { kind, risk, base: configured };
}

function spendOf(root: string, id: string, charge: number) {
  const dir = join(root, '.factory/runs', id);
  let names: string[] = [];
  try {
    names = readdirSync(dir).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new LedgerError(`${dir}: cannot read run records`);
  }
  let measured = 0;
  const unmeasured: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.json') || name.endsWith('.settings.json')) continue;
    let record: { schema?: unknown; cost_usd?: unknown } | null = null;
    try {
      record = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      // Unreadable: charged as estimated below.
    }
    const cost = record?.schema === 'run-record.v1' ? record.cost_usd : undefined;
    if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) measured += cost;
    else unmeasured.push(name);
  }
  return { measured: usd(measured), estimated: usd(unmeasured.length * charge), unmeasured };
}

function ledgerEvents(root: string, id: string): LedgerEvent[] {
  return exists(join(root, 'docs/ledger', `${id}.jsonl`)) ? verifyHistory(root, id).events : [];
}

/**
 * Computes the budget report of a spec: ceiling resolution from the spec front matter,
 * `factory.yaml` and the ledger raises, and spend from the run records. Pass `events` to reuse an
 * already verified ledger history. It works while the factory is disarmed and never writes.
 */
export function budgetReport(
  root: string,
  schemas: SchemaSet,
  id: string,
  events: LedgerEvent[] = ledgerEvents(root, id),
): BudgetReport {
  const { kind, risk, base } = baseCeiling(root, schemas, id);
  const raises = events.flatMap((event) =>
    event.raise_usd === undefined ? [] : [event.raise_usd],
  );
  const raised = usd(raises.reduce((sum, value) => sum + value, 0));
  const ceiling = usd(base + raised);
  const charge = readUnmeasuredRunUsd(root);
  const { measured, estimated, unmeasured } = spendOf(root, id, charge);
  const spend = usd(measured + estimated);
  return {
    spec: id,
    kind,
    risk,
    base_usd: base,
    raises,
    raised_usd: raised,
    ceiling_usd: ceiling,
    spend_usd: spend,
    measured_usd: measured,
    estimated_usd: estimated,
    estimated_runs: unmeasured.length,
    unmeasured_run_usd: charge,
    unmeasured_runs: unmeasured.length,
    unmeasured,
    remaining_usd: Math.max(0, usd(ceiling - spend)),
  };
}

/** True when the spend has reached the effective ceiling. */
export function exhausted(report: BudgetReport): boolean {
  return report.spend_usd >= report.ceiling_usd;
}

/** The refusal text of `factory run` when the ceiling is reached. */
export function exhaustedMessage(report: BudgetReport): string {
  return `${report.spec}: budget exhausted, spend $${report.spend_usd} has reached the ceiling $${report.ceiling_usd}`;
}

/**
 * Records the `blocked` ledger event with `failure: budget`, `spend_usd` and `ceiling_usd`.
 * It applies from `implementing`, `validating` or `reviewing`. `tip` is the ledger tip it extends.
 */
export function blockForBudget(
  root: string,
  id: string,
  issue: number,
  tip: string,
  report: BudgetReport,
): LedgerEvent {
  return transition(root, {
    spec: id,
    issue,
    prev: tip,
    to: 'blocked',
    failure: 'budget',
    budget: { spend: report.spend_usd, ceiling: report.ceiling_usd },
  });
}

/** `factory budget SPEC-NNN`. Exit 2 on malformed arguments. */
export function budgetCommand(root: string, schemas: SchemaSet, args: string[]): BudgetReport {
  if (args.length !== 1) throw usage('usage: factory budget SPEC-NNN');
  return budgetReport(root, schemas, specId(args[0]));
}

function blockedForBudget(events: LedgerEvent[]): LedgerEvent {
  const last = events.at(-1);
  if (last?.to !== 'blocked' || last.failure !== 'budget')
    throw new LedgerError('spec is not blocked for budget');
  return last;
}

const AMOUNT = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * `factory raise-challenge SPEC-NNN --usd N`. Returns the `budget.v1` challenge for the owner to
 * sign. Refuses when the spec is not blocked for budget. Exit 2 on malformed arguments.
 */
export function raiseChallenge(root: string, schemas: SchemaSet, args: string[]): BudgetChallenge {
  const text = 'usage: factory raise-challenge SPEC-NNN --usd N';
  const [id, flag, amount, ...extra] = args;
  specId(id);
  if (flag !== '--usd' || amount === undefined || extra.length > 0) throw usage(text);
  const raise = Number(amount);
  if (!AMOUNT.test(amount) || !Number.isFinite(raise) || raise <= 0 || raise > 1e9)
    throw usage('--usd must be a positive number');
  const { events, tip } = snapshot(root, specId(id));
  blockedForBudget(events);
  const report = budgetReport(root, schemas, specId(id), events);
  return {
    schema: 'budget.v1',
    spec: report.spec,
    issue: (events.at(-1) as LedgerEvent).issue,
    tip,
    spend_usd: report.spend_usd,
    ceiling_usd: report.ceiling_usd,
    raise_usd: usd(raise),
    nonce: randomBytes(32).toString('hex'),
    expires: unixSeconds() + lifetime,
  };
}

function refusal(
  token: BudgetChallenge,
  events: LedgerEvent[],
  tip: string,
  report: BudgetReport,
): string | undefined {
  const now = unixSeconds();
  if (token.expires <= now) return 'budget raise token expired';
  if (token.expires > now + lifetime) return 'budget raise token is outside its validity window';
  if (events.some((event) => event.raise_usd !== undefined && event.prev === token.tip))
    return 'budget raise token was already used';
  const last = events.at(-1);
  if (last?.to !== 'blocked' || last.failure !== 'budget') return 'spec is not blocked for budget';
  if (token.tip !== tip) return 'budget raise token is stale: the ledger tip changed';
  if (token.issue !== last.issue) return 'budget raise token has the wrong issue';
  if (token.spend_usd !== report.spend_usd || token.ceiling_usd !== report.ceiling_usd)
    return 'budget raise token does not match the current spend and ceiling';
}

/**
 * `factory raise SPEC-NNN`. Reads the owner's `budget.v1` token from stdin, verifies it with
 * `FACTORY_OWNER_PUBLIC_KEY` and, under the ledger lock, records one event that returns the spec to
 * the state it was blocked from. Any refusal exits 1 and writes nothing.
 */
export function raise(root: string, schemas: SchemaSet, args: string[]): BudgetReport {
  if (args.length !== 1) throw usage('usage: factory raise SPEC-NNN');
  const id = specId(args[0]);
  if (!armed(root)) throw new LedgerError('factory is disarmed');
  let token: BudgetChallenge;
  try {
    token = verifyRaiseToken(readToken(0), ownerKey(root));
  } catch (error) {
    if (error instanceof LedgerError && error.exitCode === 2) throw error;
    throw new LedgerError('invalid owner budget raise token');
  }
  if (token.spec !== id) throw new LedgerError('budget raise token has the wrong spec');
  const { events, tip } = snapshot(root, id);
  const problem = refusal(token, events, tip, budgetReport(root, schemas, id, events));
  if (problem) throw new LedgerError(problem);
  const blocked = blockedForBudget(events);
  try {
    transition(
      root,
      {
        spec: id,
        issue: token.issue,
        prev: token.tip,
        to: blocked.from as 'implementing' | 'validating' | 'reviewing',
        budget: { spend: token.spend_usd, ceiling: token.ceiling_usd, raise: token.raise_usd },
      },
      (_digest, history) => {
        const inside = refusal(token, history, token.tip, budgetReport(root, schemas, id, history));
        if (inside) throw new LedgerError(inside);
      },
    );
  } catch (error) {
    if (error instanceof LedgerError && error.message === 'stale ledger tip')
      throw new LedgerError('budget raise token is stale: the ledger tip changed');
    throw error;
  }
  return budgetReport(root, schemas, id);
}

/** The stderr warning for estimated runs, or null when every run has a measured cost. */
export function estimatedWarning(report: BudgetReport): string | null {
  return report.estimated_runs > 0
    ? `warning: ${report.estimated_runs} run(s) without a measured cost are charged $${report.unmeasured_run_usd} each, $${report.estimated_usd} estimated`
    : null;
}
