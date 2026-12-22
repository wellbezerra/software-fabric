import { LedgerError, type LedgerEvent } from '../ledger/index.ts';
import type { Recovery, WorkRole } from '../workflow/assignment.ts';
import { type DriveArgs, MAX_ROUND, type Rail } from './types.ts';

export const USAGE =
  'usage: factory drive SPEC-NNN [--recover <test|implementation> [--escalate]] [--rail <implementer|validator|pr-reviewer>=<claude|openai>]...';
const ROLES: string[] = ['implementer', 'validator', 'pr-reviewer'];

function usage(message: string): LedgerError {
  return new LedgerError(`${message}\n${USAGE}`, 2);
}

/** Parses `SPEC-NNN [--rail <role>=<rail>]...`. Throws a usage error (exit 2) naming the problem. */
export function parseDriveArgs(args: string[]): DriveArgs {
  const [id, ...rest] = args;
  if (!id || !/^SPEC-\d{3}$/.test(id)) throw usage(`expected SPEC-NNN, got ${id ?? '(missing)'}`);
  const rails = new Map<WorkRole, Rail>();
  let recover: Recovery | undefined;
  let escalate = false;
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    if (name === '--escalate') {
      if (escalate) throw usage('--escalate given twice');
      escalate = true;
      i -= 1;
      continue;
    }
    const value = rest[i + 1];
    if (name === '--recover') {
      if (value === undefined) throw usage('--recover needs test or implementation');
      if (value !== 'test' && value !== 'implementation')
        throw usage(`unknown recovery class: ${value}; expected test or implementation`);
      if (recover) throw usage('--recover given twice');
      recover = value;
      continue;
    }
    if (name !== '--rail') throw usage(`unknown option: ${name}`);
    if (value === undefined) throw usage('--rail needs <role>=<rail>');
    const match = /^([^=]+)=([^=]+)$/.exec(value);
    if (!match) throw usage(`malformed --rail ${value}; expected <role>=<rail>`);
    const [, role = '', rail = ''] = match;
    if (!ROLES.includes(role)) throw usage(`unknown role in --rail: ${role}`);
    if (rail !== 'claude' && rail !== 'openai') throw usage(`unknown rail in --rail: ${rail}`);
    if (rails.has(role as WorkRole)) throw usage(`--rail given twice for ${role}`);
    rails.set(role as WorkRole, rail);
  }
  if (escalate && recover !== 'test') throw usage('--escalate requires --recover test');
  return { id, rails, ...(recover ? { recover } : {}), ...(escalate ? { escalate } : {}) };
}

export type Plan =
  | { kind: 'owner-gate' }
  | { kind: 'done' }
  | { kind: 'blocked'; message: string }
  | { kind: 'session'; role: WorkRole }
  | { kind: 'publish' }
  | { kind: 'merge' }
  | { kind: 'stuck'; message: string };

/** The named failure of a blocked event, with the recovery action it waits for. */
export function blockedMessage(event: LedgerEvent): string {
  const spec = event.spec;
  switch (event.failure) {
    case 'budget':
      return `${spec} is blocked: budget exhausted (spend $${event.spend_usd ?? '?'} of $${event.ceiling_usd ?? '?'}); the owner raises it with factory raise-challenge and factory raise`;
    case 'test':
      return `${spec} is blocked: test-bug; recover with factory drive ${spec} --recover test, or classify a validation block with factory submit ${spec} --failure test`;
    case 'implementation':
      return `${spec} is blocked: implementation-bug; recover with factory drive ${spec} --recover implementation`;
    default:
      return `${spec} is blocked after ${event.from ?? 'a step'}${event.notes ? `: ${event.notes}` : ''}; recover with factory drive ${spec} --recover test|implementation`;
  }
}

/**
 * Picks the next step from the last ledger event. `published` is true once this tip was published.
 * `fullRound` is the round of the last full-gate event (0 when none): the implementer's delivery
 * would start validation round `fullRound + 1`, so it does not start when that is the third, unless
 * `updating`: an update delivery starts no round.
 */
export function planStep(
  last: LedgerEvent,
  published: boolean,
  fullRound = 0,
  updating = false,
): Plan {
  switch (last.to) {
    case 'draft':
      return { kind: 'owner-gate' };
    case 'merged':
      return { kind: 'done' };
    case 'blocked':
      return { kind: 'blocked', message: blockedMessage(last) };
    case 'approved':
    case 'implementing':
      // An update never starts or counts a validation round, so the round limit does not stop it.
      if (!updating && fullRound + 1 >= MAX_ROUND)
        return {
          kind: 'stuck',
          message: `${last.spec} is not converging: ${fullRound} validation rounds failed to deliver; the next delivery would start round ${fullRound + 1}, the third; stopping before the implementer starts`,
        };
      return { kind: 'session', role: 'implementer' };
    case 'validating':
      if ((last.round ?? 1) >= MAX_ROUND)
        return {
          kind: 'stuck',
          message: `${last.spec} is not converging: validation round ${last.round} would be the third; stopping before it starts`,
        };
      return { kind: 'session', role: 'validator' };
    case 'reviewing':
      return published ? { kind: 'session', role: 'pr-reviewer' } : { kind: 'publish' };
    case 'awaiting_merge':
      return { kind: 'merge' };
  }
}
