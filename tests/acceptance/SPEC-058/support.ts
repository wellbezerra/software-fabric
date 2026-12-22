import { expect } from 'vitest';
// Reused harness named by the spec (SPEC-033, which re-exports SPEC-029 and SPEC-018).
import {
  events,
  type Fixture,
  type LedgerEvent,
  ledgerBytes,
  worktreeOf,
} from '../SPEC-033/support.ts';

export * from '../SPEC-033/support.ts';

/** The fixture's claude rail: the validator model ran round one; the implementer model differs. */
export const ROUND_ONE_VALIDATOR = 'claude-haiku-5-5';
export const IMPLEMENTER = 'claude-sonnet-5-5';
/** Another model of the fixture, neither the packet's nor the implementer's. */
export const OTHER_MODEL = 'claude-opus-5-5';

/** Domain rule: this text appears in no output of next, submit or drive. */
export const REMOVED_REFUSAL = "earlier validator's model";

export const IMPLEMENTER_REFUSAL = `used the implementer's model ${IMPLEMENTER}`;
export const UNMOVED_HEAD_REFUSAL = 'test recovery must move HEAD';
export const MISMATCH_REFUSAL = 'result does not match assignment, model or current HEAD';

/** A snapshot of the ledger drive starts from (the main checkout's ledger). */
export interface DriveStart {
  bytes: Buffer;
  events: LedgerEvent[];
}

export async function driveStart(fx: Fixture): Promise<DriveStart> {
  return { bytes: await ledgerBytes(fx.dir), events: await events(fx.dir) };
}

/**
 * Domain rule "ledger unchanged" for a drive refusal: the main ledger keeps its bytes and the
 * worktree copy, when it exists, has the same events as the ledger drive started from.
 */
export async function expectDriveLedgerUnchanged(fx: Fixture, start: DriveStart): Promise<void> {
  expect(await ledgerBytes(fx.dir)).toEqual(start.bytes);
  const copy = await ledgerBytes(worktreeOf(fx));
  if (copy.length > 0) expect(await events(worktreeOf(fx))).toEqual(start.events);
}

/** Every text an outcome printed, for checks on what it must or must not say. */
export function said(outcome: { stdout?: string; stderr?: string; error?: string | undefined }) {
  return [outcome.stdout ?? '', outcome.stderr ?? '', outcome.error ?? ''].join('\n');
}
