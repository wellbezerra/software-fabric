/** The spec kind, from the spec front matter. */
export type SpecKind = 'factory' | 'product';

/** The spec risk, from the spec front matter. */
export type SpecRisk = 'low' | 'medium' | 'high';

/**
 * The built-in base ceilings in USD, used when a spec has `budget: default` and `factory.yaml`
 * has no `budgets.<kind>.<risk>`.
 */
export const DEFAULT_CEILINGS: Record<SpecKind, Record<SpecRisk, number>> = {
  factory: { low: 5, medium: 10, high: 20 },
  product: { low: 3, medium: 6, high: 12 },
};

/**
 * The JSON printed by `factory budget SPEC-NNN`. USD amounts are rounded to six decimals.
 */
export interface BudgetReport {
  spec: string;
  kind: SpecKind;
  risk: SpecRisk;
  /** Base ceiling: the numeric `budget` of the spec, else `factory.yaml` `budgets`, else the built-in default. */
  base_usd: number;
  /** Every owner raise recorded in the ledger, in order. */
  raises: number[];
  /** Sum of `raises`. */
  raised_usd: number;
  /** Effective ceiling: `base_usd` plus `raised_usd`. */
  ceiling_usd: number;
  /** Total spend: `measured_usd` plus `estimated_usd`. The ceiling check uses it. */
  spend_usd: number;
  /** Sum of the numeric `cost_usd` over the run records of `.factory/runs/SPEC-NNN/`. */
  measured_usd: number;
  /** `estimated_runs` times `unmeasured_run_usd`. */
  estimated_usd: number;
  /** Number of runs charged the estimate: no numeric non-negative `cost_usd`, or an unreadable or invalid record. */
  estimated_runs: number;
  /** The charge per estimated run: `factory.yaml` `budget.unmeasured_run_usd`, default 1. */
  unmeasured_run_usd: number;
  /** Same count as `estimated_runs`. */
  unmeasured_runs: number;
  /** File names of the estimated records. */
  unmeasured: string[];
  /** `ceiling_usd` minus `spend_usd`, never below zero. */
  remaining_usd: number;
}

/**
 * The challenge printed by `factory raise-challenge SPEC-NNN --usd N`. The owner signs its exact JSON
 * bytes (no trailing line feed) with the same Ed25519 key, encoding and 15-minute expiry as the
 * `approval.v1` challenge, and the token goes to `factory raise SPEC-NNN` on stdin.
 */
export interface BudgetChallenge {
  schema: 'budget.v1';
  spec: string;
  issue: number;
  /** The ledger tip, which must still be the budget block event. */
  tip: string;
  /** Spend at signing time; must equal the current spend. */
  spend_usd: number;
  /** Effective ceiling before the raise; must equal the current ceiling. */
  ceiling_usd: number;
  /** The raise N in USD, greater than zero. */
  raise_usd: number;
  /** 32 random bytes as 64 lowercase hex characters. */
  nonce: string;
  /** Unix seconds; at most 15 minutes after signing. */
  expires: number;
}

/** One `factory.yaml` `prices.<model>` entry, in USD per million tokens. */
export interface ModelPrice {
  input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  /** Optional price of cached input tokens; without it they are charged at the input price. */
  cached_input_usd_per_mtok?: number;
}
