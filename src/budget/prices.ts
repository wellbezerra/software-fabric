import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { LedgerError } from '../ledger/index.ts';
import type { ModelPrice } from './types.ts';

function amount(value: unknown, name: string, required: boolean): number | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new LedgerError(`factory.yaml: ${name} must be a non-negative number`);
  return value;
}

/**
 * Reads the optional `prices` map of `factory.yaml`: model name to `input_usd_per_mtok` and
 * `output_usd_per_mtok`, plus an optional `cached_input_usd_per_mtok`. An absent file or map gives
 * an empty table; a malformed entry throws a {@link LedgerError} (exit 1).
 */
export function readPrices(root: string): Record<string, ModelPrice> {
  let prices: unknown;
  try {
    prices = (
      parse(readFileSync(join(root, 'factory.yaml'), 'utf8')) as { prices?: unknown } | null
    )?.prices;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new LedgerError('factory.yaml: cannot read prices');
  }
  if (prices === undefined || prices === null) return {};
  if (typeof prices !== 'object' || Array.isArray(prices))
    throw new LedgerError('factory.yaml: prices must be a mapping');
  const table: Record<string, ModelPrice> = {};
  for (const [model, entry] of Object.entries(prices)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
      throw new LedgerError(`factory.yaml: prices.${model} must be a mapping`);
    const e = entry as Record<string, unknown>;
    const cached = amount(
      e.cached_input_usd_per_mtok,
      `prices.${model}.cached_input_usd_per_mtok`,
      false,
    );
    table[model] = {
      input_usd_per_mtok: amount(
        e.input_usd_per_mtok,
        `prices.${model}.input_usd_per_mtok`,
        true,
      ) as number,
      output_usd_per_mtok: amount(
        e.output_usd_per_mtok,
        `prices.${model}.output_usd_per_mtok`,
        true,
      ) as number,
      ...(cached === undefined ? {} : { cached_input_usd_per_mtok: cached }),
    };
  }
  return table;
}

/**
 * Cost in USD, rounded to six decimals, of one session. `inputTokens` includes `cachedTokens`.
 * Cached tokens are charged at `cached_input_usd_per_mtok` when set, else at the input price.
 * Returns null when there is no price or a token count is missing.
 */
export function costUsd(
  price: ModelPrice | undefined,
  inputTokens: number | null,
  cachedTokens: number | null,
  outputTokens: number | null,
): number | null {
  if (price === undefined || inputTokens === null || outputTokens === null) return null;
  const cached = Math.min(cachedTokens ?? 0, inputTokens);
  const cachedRate = price.cached_input_usd_per_mtok ?? price.input_usd_per_mtok;
  const usd =
    ((inputTokens - cached) * price.input_usd_per_mtok +
      cached * cachedRate +
      outputTokens * price.output_usd_per_mtok) /
    1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

/** The default charge in USD for a run whose cost was not measured. */
export const DEFAULT_UNMEASURED_RUN_USD = 1;

/**
 * Reads `factory.yaml` `budget.unmeasured_run_usd`: the USD charged for a run without a measured
 * cost (timeout, unparsable output, no price) and for an unreadable or invalid run record. Absent
 * gives {@link DEFAULT_UNMEASURED_RUN_USD}; anything but a non-negative number throws a
 * {@link LedgerError} (exit 1).
 */
export function readUnmeasuredRunUsd(root: string): number {
  let budget: unknown;
  try {
    budget = (
      parse(readFileSync(join(root, 'factory.yaml'), 'utf8')) as { budget?: unknown } | null
    )?.budget;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return DEFAULT_UNMEASURED_RUN_USD;
    throw new LedgerError('factory.yaml: cannot read budget');
  }
  if (budget === undefined || budget === null) return DEFAULT_UNMEASURED_RUN_USD;
  if (typeof budget !== 'object' || Array.isArray(budget))
    throw new LedgerError('factory.yaml: budget must be a mapping');
  const value = (budget as Record<string, unknown>).unmeasured_run_usd;
  if (value === undefined) return DEFAULT_UNMEASURED_RUN_USD;
  return amount(value, 'budget.unmeasured_run_usd', true) as number;
}
