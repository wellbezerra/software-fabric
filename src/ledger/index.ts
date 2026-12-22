import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { project, publish, rejectUnsafePath } from '../checkpoint/index.ts';
import { loadSchemas } from '../contracts/index.ts';
import { checkBody } from '../specs/body.ts';
import { parseFrontMatter } from '../specs/index.ts';
import { acceptanceOnly, clean, head, isUpdateMerge, runGate } from './git.ts';
import {
  activeUpdate,
  allowed,
  type Criterion,
  complete,
  evidenceProblem,
  history,
  type LedgerEvent,
  type Spec,
  type TransitionRequest,
} from './state.ts';

export type { LedgerEvent, LedgerState, TransitionRequest, UpdateEvidence } from './state.ts';
export { activeUpdate } from './state.ts';

export class LedgerError extends Error {
  readonly exitCode: 1 | 2;

  constructor(message: string, exitCode: 1 | 2 = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

const schemaDir = fileURLToPath(new URL('../../schemas/', import.meta.url));
let schemas: ReturnType<typeof loadSchemas> | undefined;

function schema(name: string) {
  schemas ??= loadSchemas(schemaDir);
  const validate = schemas.get(name);
  if (!validate) throw new LedgerError(`missing schema ${name}`, 2);
  return validate;
}

function pathFor(spec: string): string {
  if (!/^SPEC-\d{3}$/.test(spec)) throw new LedgerError('expected SPEC-NNN', 2);
  return `docs/ledger/${spec}.jsonl`;
}

function specFor(root: string, spec: string): Spec & { scopeSha256: string } {
  try {
    const dir = join(root, 'docs/specs');
    const files = readdirSync(dir).filter(
      (file) => file.startsWith(`${spec}-`) && file.endsWith('.md'),
    );
    if (files.length !== 1 || !files[0]) throw new Error('expected one spec');
    const bytes = readFileSync(join(dir, files[0]));
    const lines = bytes.toString('utf8').split(/\r?\n/);
    const fm = parseFrontMatter(lines);
    if (!fm.ok) throw new Error('invalid front matter');
    const { data, end } = fm.value;
    if (
      data.id !== spec ||
      typeof data.issue !== 'number' ||
      !Number.isSafeInteger(data.issue) ||
      data.issue < 1
    ) {
      throw new Error('invalid spec identity');
    }
    const { criteria } = checkBody(lines, end, spec, String(data.title));
    const deferred = Array.isArray(data.deferred_proofs) ? data.deferred_proofs : [];
    return {
      issue: data.issue,
      scopeSha256: createHash('sha256').update(bytes).digest('hex'),
      criteria: criteria.map(({ n }) => `AC${n}`),
      deferred: new Set(deferred.flatMap((entry) => /^AC\d+\b/.exec(String(entry)) ?? [])),
    };
  } catch (error) {
    throw new LedgerError(`${spec}: cannot load spec (${(error as Error).message})`, 2);
  }
}

function readLedger(file: string, missingAllowed: boolean): Buffer | null {
  try {
    return readFileSync(file);
  } catch (error) {
    if (missingAllowed && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new LedgerError(`${file}: cannot read ledger`, 2);
  }
}

function acceptsValidationHead(root: string, spec: string, base: string, candidate: string) {
  return base === candidate || acceptanceOnly(root, spec, base, candidate);
}

function inspect(root: string, bytes: Buffer, file: string, id: string, spec: Spec) {
  const events: LedgerEvent[] = [];
  let tip: string | null = null;
  let start = 0;
  if (bytes.length === 0) throw new LedgerError(`${file}:1 empty ledger`);
  while (start < bytes.length) {
    const fail = (message: string): never => {
      throw new LedgerError(`${file}:${events.length + 1} ${message}`);
    };
    const end = bytes.indexOf(10, start);
    if (end === -1) fail('incomplete line');
    const raw = bytes.subarray(start, end);
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw));
    } catch {
      fail('invalid UTF-8 JSON');
    }
    if (!schema('ledger-event.v1')(value)) fail('invalid ledger event schema');
    const event = value as LedgerEvent;
    if (event.spec !== id || event.issue !== spec.issue) fail('wrong spec or issue');
    if (event.prev !== tip || event.from !== (events.at(-1)?.to ?? null))
      fail('broken ledger chain');
    const problem = evidenceProblem(
      event,
      events,
      spec,
      (base, candidate) => acceptsValidationHead(root, event.spec, base, candidate),
      (base, develop, candidate) => isUpdateMerge(root, base, develop, candidate),
    );
    if (problem) fail(problem);
    tip = createHash('sha256').update(raw).digest('hex');
    events.push(event);
    start = end + 1;
  }
  return { events, tip };
}

export function verifyHistory(root: string, id: string) {
  const file = join(root, pathFor(id));
  const bytes = readLedger(file, false);
  if (!bytes) throw new LedgerError(`${file}: cannot read ledger`, 2);
  return inspect(root, bytes, file, id, specFor(root, id));
}

export function verify(root: string, id: string): LedgerEvent[] {
  return verifyHistory(root, id).events;
}

interface Result {
  spec: string;
  role: 'implementer' | 'validator' | 'reviewer' | 'pr-reviewer';
  model: string;
  tool: string;
  head_sha: string;
  pr?: number;
  status?: string;
  verdict?: string;
  notes?: string;
  deviations?: NonNullable<LedgerEvent['deviations']>;
  criteria?: Criterion[];
}

function budgetEvent(
  request: TransitionRequest,
  last: LedgerEvent | undefined,
  from: LedgerEvent['to'] | null,
  budget: NonNullable<TransitionRequest['budget']>,
): LedgerEvent {
  const raise = budget.raise !== undefined;
  if (!allowed(last, request.to, raise ? undefined : request.failure, raise))
    throw new LedgerError('invalid transition');
  return {
    schema: 'ledger-event.v1',
    ts: new Date().toISOString(),
    spec: request.spec,
    issue: request.issue,
    from,
    to: request.to,
    role: 'planner',
    model: 'factory',
    tool: 'factory',
    verdict: null,
    notes: null,
    prev: request.prev,
    ...(last?.sha ? { sha: last.sha } : {}),
    ...(raise ? {} : { failure: 'budget' as const }),
    spend_usd: budget.spend,
    ceiling_usd: budget.ceiling,
    ...(raise ? { raise_usd: budget.raise } : {}),
  };
}

function buildEvent(
  root: string,
  path: string,
  request: TransitionRequest,
  events: LedgerEvent[],
  spec: ReturnType<typeof specFor>,
): LedgerEvent {
  const { last, validation, round } = history(events);
  const from = last?.to ?? null;
  const failure = request.failure ?? (from === 'blocked' ? last?.failure : undefined);
  const to = request.to;
  if (request.failure === 'budget' && !request.budget) throw new LedgerError('invalid transition');
  if (request.budget) return budgetEvent(request, last, from, request.budget);
  if (!allowed(last, to, failure, false, request.update !== undefined))
    throw new LedgerError('invalid transition');
  if ((to === 'approved' || to === 'merged') && request.internal !== true) {
    throw new LedgerError('transition requires an internal input');
  }

  let result: Result | undefined;
  if (request.result !== undefined) {
    if (!schema('result.v1')(request.result)) throw new LedgerError('invalid result schema');
    result = request.result as Result;
    if (result.spec !== request.spec) throw new LedgerError('wrong result spec');
  }
  const event: LedgerEvent = {
    schema: 'ledger-event.v1',
    ts: new Date().toISOString(),
    spec: request.spec,
    issue: request.issue,
    from,
    to,
    role: result?.role ?? 'planner',
    model: result?.model ?? 'factory',
    tool: result?.tool ?? 'factory',
    verdict: result?.status ?? result?.verdict ?? null,
    notes: result?.notes ?? null,
    prev: request.prev,
  };

  if (request.update) return updateEvent(root, path, request, event, events, result);

  if (from === 'implementing' || from === 'validating') {
    const isFast = from === 'implementing';
    if (result && result.role !== (isFast ? 'implementer' : 'validator'))
      throw new LedgerError('wrong result role');
    const sha = head(root);
    if (
      (result && result.head_sha !== sha) ||
      (!isFast &&
        (!validation?.sha || !acceptsValidationHead(root, request.spec, validation.sha, sha)))
    )
      throw new LedgerError('result or validation HEAD changed');
    const expectedRound = isFast ? round : validation?.round;
    if (request.round !== undefined && request.round !== expectedRound)
      throw new LedgerError('incorrect validation round');
    if (
      isFast &&
      to === 'validating' &&
      history(events).full?.to === 'blocked' &&
      history(events).full?.sha === sha
    ) {
      throw new LedgerError('implementation correction must change HEAD');
    }
    const gate = isFast ? 'gate:fast' : 'gate:full';
    const exitCode = runGate(root, path, gate, sha);
    Object.assign(event, { sha, gate, exit_code: exitCode });
    const completeResult = isFast
      ? result?.status === 'READY'
      : result?.verdict === 'VALIDATED' && complete(result.criteria ?? [], spec);
    event.to = exitCode === 0 && completeResult ? (isFast ? 'validating' : 'reviewing') : 'blocked';
    if (!isFast) {
      event.round = validation?.round ?? round;
      if (result?.criteria)
        event.criteria = result.criteria.map(({ id, status }) => ({ id, status }));
      if (failure && event.to === 'blocked') event.failure = failure;
    }
    if (isFast && (event.to === 'validating' || result?.deviations))
      event.deviations = result?.deviations ?? [];
  }
  if (event.to === 'validating') {
    if (request.round !== undefined && request.round !== round)
      throw new LedgerError('incorrect validation round');
    event.round = round;
    if (request.validatorAssignment !== undefined)
      event.validatorAssignment = request.validatorAssignment;
    if (from === 'blocked') {
      clean(root, path);
      event.sha = head(root);
    }
  }
  if (from === 'blocked' && failure) event.failure = failure;
  if (from === 'reviewing') {
    if (result?.role !== 'pr-reviewer') throw new LedgerError('PR reviewer result required');
    const sha = head(root);
    if (result.head_sha !== sha) throw new LedgerError('reviewed HEAD changed');
    event.sha = sha;
    if (to === 'awaiting_merge' && result.pr !== undefined) event.pr = result.pr;
  }
  if (to === 'approved') event.scope_sha256 = spec.scopeSha256;
  if (to === 'merged') {
    const delivery = request.delivery;
    if (!delivery || delivery.pr !== last?.pr || delivery.sha !== head(root))
      throw new LedgerError('verified remote delivery evidence is required');
    event.sha = delivery.sha;
    event.pr = delivery.pr;
    event.merge_sha = delivery.mergeSha;
  }
  return event;
}

/**
 * Completes an update event. Without a result it is the entry from review: it records the head it
 * starts from. With an implementer result it is the outcome: a READY merge runs the full gate at its
 * head and enters `reviewing` when green; anything else is `blocked` without a validation round.
 */
function updateEvent(
  root: string,
  path: string,
  request: TransitionRequest,
  event: LedgerEvent,
  events: LedgerEvent[],
  result: Result | undefined,
): LedgerEvent {
  const update = request.update as NonNullable<TransitionRequest['update']>;
  const { last, full } = history(events);
  const sha = head(root);
  event.update = { develop_sha: update.develop_sha, files: [...update.files] };
  if (!result) {
    if (event.to !== 'implementing' || last?.sha !== sha)
      throw new LedgerError('update requires the reviewed HEAD');
    clean(root, path);
    event.sha = sha;
    return event;
  }
  if (last?.to !== 'implementing' || result.role !== 'implementer' || result.head_sha !== sha)
    throw new LedgerError('result or update HEAD changed');
  const entry = activeUpdate(events);
  if (!entry) throw new LedgerError('invalid transition');
  event.sha = sha;
  event.round = full?.round ?? 1;
  event.deviations = result.deviations ?? [];
  if (result.status === 'READY') {
    event.gate = 'gate:full';
    event.exit_code = runGate(root, path, 'gate:full', sha);
  }
  event.to = event.gate && event.exit_code === 0 ? 'reviewing' : 'blocked';
  return event;
}

function acquire(root: string, spec: string) {
  let armed: unknown;
  try {
    armed = parse(readFileSync(join(root, 'factory.yaml'), 'utf8'))?.armed;
  } catch {
    throw new LedgerError('factory is disarmed');
  }
  if (armed !== true) throw new LedgerError('factory is disarmed');
  const path = pathFor(spec);
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new LedgerError('ledger is locked by another writer');
    throw error;
  }
  return { path, file, lock };
}

/**
 * Builds the events of `requests` in order, each on the history that includes the one before, and
 * appends them with one write under the ledger lock. When any event cannot be built or fails its
 * evidence check, nothing is written. The first request names the current ledger tip; later
 * requests chain to the event before them.
 */
function append(
  root: string,
  requests: [TransitionRequest, ...Omit<TransitionRequest, 'prev'>[]],
  check?: (scopeSha256: string, events: LedgerEvent[]) => void,
): LedgerEvent[] {
  const [first] = requests;
  const { path, file, lock } = acquire(root, first.spec);
  try {
    try {
      rejectUnsafePath(root, first.spec);
    } catch (error) {
      throw new LedgerError(`checkpoint path is unsafe: ${(error as Error).message}`);
    }
    const spec = specFor(root, first.spec);
    if (spec.issue !== first.issue) throw new LedgerError('wrong request issue');
    const bytes = readLedger(file, true);
    const { tip, events } = bytes
      ? inspect(root, bytes, file, first.spec, spec)
      : { tip: null, events: [] };
    if (first.prev !== tip) throw new LedgerError('stale ledger tip');
    check?.(spec.scopeSha256, events);
    const added: LedgerEvent[] = [];
    let lines = '';
    let prev = tip;
    for (const [index, request] of requests.entries()) {
      if (request.spec !== first.spec || request.issue !== first.issue)
        throw new LedgerError('chained requests must name the same spec and issue');
      const event = buildEvent(root, path, { ...request, prev }, events, spec);
      if (!schema('ledger-event.v1')(event)) throw new LedgerError('invalid ledger event schema');
      const problem = evidenceProblem(
        event,
        events,
        spec,
        (base, candidate) => acceptsValidationHead(root, event.spec, base, candidate),
        (base, develop, candidate) => isUpdateMerge(root, base, develop, candidate),
      );
      if (problem) throw new LedgerError(problem);
      const raw = JSON.stringify(event);
      prev = createHash('sha256').update(raw).digest('hex');
      lines += `${raw}\n`;
      events.push(event);
      added.push(event);
      if (index === 0 && requests.length > 1 && event.from !== 'blocked')
        throw new LedgerError('invalid transition');
    }
    const checkpoint = project(events, prev ?? '');
    if (!schema('checkpoint.v1')(checkpoint)) throw new LedgerError('invalid checkpoint schema');
    const temp = join(lock, 'next');
    writeFileSync(temp, Buffer.concat([bytes ?? Buffer.alloc(0), Buffer.from(lines)]), {
      flag: 'wx',
      flush: true,
    });
    renameSync(temp, file);
    try {
      publish(root, checkpoint);
    } catch (error) {
      throw new LedgerError(
        `ledger appended at tip ${checkpoint.tip} but the checkpoint was not published: ${(error as Error).message}; run \`factory context ${first.spec}\` for the verified state`,
      );
    }
    return added;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function transition(
  root: string,
  request: TransitionRequest,
  check?: (scopeSha256: string, events: LedgerEvent[]) => void,
): LedgerEvent {
  return append(root, [request], check)[0] as LedgerEvent;
}

/**
 * Recovers a blocked spec: appends the recovery transition (`blocked` to `validating` or
 * `implementing`) and the normal outcome of the delivered result as two events in one locked write.
 * If the second event cannot be built or fails its evidence, neither is written.
 */
export function recoverTransition(
  root: string,
  recovery: TransitionRequest,
  outcome: Omit<TransitionRequest, 'prev'>,
  check?: (scopeSha256: string, events: LedgerEvent[]) => void,
): LedgerEvent[] {
  if (recovery.to !== 'validating' && recovery.to !== 'implementing')
    throw new LedgerError('invalid transition');
  return append(root, [recovery, outcome], check);
}
