import { join, matchesGlob } from 'node:path';
import { approve, challenge } from '../approval/index.ts';
import type { SchemaSet } from '../contracts/index.ts';
import { acceptanceOnly, clean, head } from '../ledger/git.ts';
import {
  LedgerError,
  type LedgerEvent,
  recoverTransition,
  transition,
  verifyHistory,
} from '../ledger/index.ts';
import { checkResultIndependence, type ModelResult } from '../models/index.ts';
import {
  checkPacket,
  json,
  loadPacket,
  makePacket,
  packetPath,
  type Rail,
  type Recovery,
  recoveryProblem,
  roleFor,
  savePacket,
  updateOf,
} from './assignment.ts';
import { createDraft } from './draft.ts';
import { acceptance, protectedPath } from './paths.ts';
import { armed, changedPaths, exists, readSpec, rejectSymlinks, specFiles } from './repository.ts';
import { updateDeliveryProblem } from './update.ts';

type Command = 'new' | 'status' | 'challenge' | 'approve' | 'next' | 'submit';
type Failure = 'implementation' | 'test';

interface Result extends ModelResult {
  head_sha: string;
  status?: string;
  verdict?: string;
  files?: string[];
  deviations?: { path: string; reason: string }[];
}

function options(args: string[], allowed: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    if (!name || !allowed.includes(name) || values.has(name) || !value || value.startsWith('--'))
      throw new LedgerError(`invalid option: ${name ?? ''}`, 2);
    values.set(name, value);
  }
  return values;
}

/** The verified implementation event and the event of every update implementer, in order. */
export function updateImplementers(
  events: ReturnType<typeof snapshot>['events'],
  implementation: ReturnType<typeof snapshot>['events'][number],
) {
  return [
    implementation,
    ...events.filter(
      (event) =>
        event.update !== undefined && event.from === 'implementing' && event.role === 'implementer',
    ),
  ];
}

export function snapshot(root: string, id: string) {
  rejectSymlinks(join(root, 'docs/ledger', `${id}.jsonl`));
  rejectSymlinks(join(root, 'docs/specs'));
  for (const file of specFiles(root, id)) rejectSymlinks(join(root, file));
  const { events, tip } = verifyHistory(root, id);
  const last = events.at(-1);
  if (!tip || !last) throw new LedgerError(`${id}: empty ledger`);
  return { events, tip, last };
}

function status(root: string, id: string) {
  const { events, tip, last } = snapshot(root, id);
  return {
    spec: id,
    issue: last.issue,
    state: last.to,
    tip,
    round: events.findLast((event) => event.round !== undefined)?.round ?? null,
    armed: armed(root),
  };
}

function requireIndependent(
  events: ReturnType<typeof snapshot>['events'],
  result: ModelResult,
  recover?: Recovery,
) {
  if (result.role === 'implementer') return;
  const implementation = events.findLast(
    (event) => event.from === 'implementing' && event.to === 'validating',
  );
  if (!implementation) throw new LedgerError('no verified implementer for assignment');
  // Each update implementer counts as an implementer too (R-09).
  for (const implementer of updateImplementers(events, implementation)) {
    const problems = checkResultIndependence(implementer, result);
    if (problems.length > 0) throw new LedgerError(problems.join('\n'));
  }
  if (recover === 'test') {
    // Earlier validators are the models of every ledger event a validator wrote.
    const earlier = events.find(
      (event) => event.role === 'validator' && event.model === result.model,
    );
    if (earlier)
      throw new LedgerError(`recovery validator used an earlier validator's model ${result.model}`);
  }
}

export function requireApprovedScope(
  events: ReturnType<typeof snapshot>['events'],
  digest: string,
) {
  const approval = events.findLast((event) => event.to === 'approved');
  if (!approval?.scope_sha256 || approval.scope_sha256 !== digest)
    throw new LedgerError('current spec does not match the approved scope');
}

function next(
  root: string,
  schemas: SchemaSet,
  id: string,
  rail?: Rail,
  recover?: Recovery,
  escalate = false,
  modelsRoot = root,
) {
  const spec = readSpec(root, schemas, id);
  let { events, tip, last } = snapshot(root, id);
  requireApprovedScope(events, spec.digest);
  if (recover) {
    const problem = recoveryProblem(last, recover);
    if (problem) throw new LedgerError(problem);
  }
  const role = roleFor(last, recover);
  const sha = head(root);
  if (role !== 'implementer' && last.sha !== sha) throw new LedgerError('assignment HEAD changed');

  let path = packetPath(root, id, tip);
  const existing = exists(path) ? loadPacket(schemas, path) : undefined;
  // A failed session can commit before its result is quarantined. Revalidate the
  // original assignment, including its read list, without rebasing its write boundary.
  const retry = existing && last.to === 'implementing' && existing.base_sha !== sha;
  const packet = makePacket(
    root,
    schemas,
    spec,
    last,
    tip,
    retry ? existing.base_sha : sha,
    rail ?? existing?.rail,
    recover,
    escalate,
    modelsRoot,
    updateOf(events, last),
  );
  requireIndependent(events, packet, recover);
  if (existing) {
    if (last.to === 'approved') throw new LedgerError('conflicting assignment on approval');
    checkPacket(existing, packet);
    if (retry) {
      if (exists(join(root, packet.result_path)))
        throw new LedgerError('conflicting stored assignment');
      clean(root, `docs/ledger/${id}.jsonl`);
      if (!packet.update)
        implementationChanges(root, packet.base_sha, { head_sha: sha }, packet.writes);
    }
    return existing;
  }
  if (last.to === 'approved') {
    transition(
      root,
      { spec: id, issue: spec.issue, prev: tip, to: 'implementing' },
      (digest, history) => requireApprovedScope(history, digest),
    );
    ({ tip, last } = snapshot(root, id));
    if (last.to !== 'implementing' || head(root) !== sha)
      throw new LedgerError('state or HEAD changed while issuing assignment');
    packet.result_path = `.factory/results/${id}/${tip}.json`;
    path = packetPath(root, id, tip);
    if (!schemas.get('packet.v1')?.(packet)) throw new LedgerError('invalid assignment packet');
  }
  savePacket(schemas, path, packet, root);
  return packet;
}

function implementationChanges(
  root: string,
  base: string,
  result: Pick<Result, 'head_sha' | 'files' | 'deviations'>,
  writes: string[],
) {
  const changes = changedPaths(root, base, result.head_sha);
  const declared = new Set(result.deviations?.map(({ path }) => path));
  for (const path of [...changes, ...(result.files ?? []), ...declared]) {
    if (
      protectedPath(path) ||
      path === acceptance ||
      path.startsWith(`${acceptance}/`) ||
      path.includes('\\') ||
      path.split('/').some((part) => part === '..' || part === '.' || part === '')
    )
      throw new LedgerError(`implementation cannot touch ${path}`);
    if (!writes.some((pattern) => matchesGlob(path, pattern)) && !declared.has(path))
      throw new LedgerError(`undeclared deviation: ${path}`);
  }
}

function submit(
  root: string,
  schemas: SchemaSet,
  id: string,
  failure?: Failure,
  modelsRoot = root,
) {
  const spec = readSpec(root, schemas, id);
  const { events, last, tip } = snapshot(root, id);
  requireApprovedScope(events, spec.digest);
  if (last.to === 'approved') throw new LedgerError('no active assignment');
  if (last.to === 'blocked' && !exists(packetPath(root, id, tip)))
    throw new LedgerError('cannot assign work in blocked; start a recovery with next --recover');
  const packet = loadPacket(schemas, packetPath(root, id, tip));
  const recover = packet.recover;
  const role = roleFor(last, recover);
  checkPacket(
    packet,
    makePacket(
      root,
      schemas,
      spec,
      last,
      tip,
      packet.base_sha,
      packet.rail,
      recover,
      packet.escalated === true,
      modelsRoot,
      updateOf(events, last),
    ),
  );
  if (failure && role !== 'validator')
    throw new LedgerError('--failure requires a validator result', 2);

  const path = join(root, packet.result_path);
  if (!exists(path)) throw new LedgerError('no result for the current assignment');
  const value = json(path);
  if (!schemas.get('result.v1')?.(value)) throw new LedgerError('invalid result.v1');
  const result = value as Result;
  const sha = head(root);
  if (
    result.spec !== id ||
    result.role !== role ||
    result.model !== packet.model ||
    result.head_sha !== sha
  )
    throw new LedgerError('result does not match assignment, model or current HEAD');
  requireIndependent(events, result, recover);

  if (recover === 'test') {
    if (sha === last.sha) throw new LedgerError('test recovery must move HEAD');
    if (!acceptanceOnly(root, id, packet.base_sha, sha))
      throw new LedgerError(`test recovery may change only ${acceptance}/${id}`);
  }
  if (role === 'implementer') {
    const refused = updateDeliveryProblem(root, packet, result);
    if (refused) throw new LedgerError(refused);
    if (!packet.update) implementationChanges(root, packet.base_sha, result, packet.writes);
  } else {
    if (packet.base_sha !== last.sha)
      throw new LedgerError('assignment base differs from ledger SHA');
    if (
      sha !== last.sha &&
      (role !== 'validator' || !acceptanceOnly(root, id, packet.base_sha, sha))
    )
      throw new LedgerError('HEAD changed outside the assigned validation boundary');
  }

  const to =
    role === 'implementer'
      ? result.status === 'READY'
        ? packet.update
          ? 'reviewing'
          : 'validating'
        : 'blocked'
      : role === 'validator'
        ? result.verdict === 'VALIDATED'
          ? 'reviewing'
          : 'blocked'
        : result.verdict === 'APPROVED'
          ? 'awaiting_merge'
          : 'implementing';
  const outcome = {
    spec: id,
    issue: spec.issue,
    to,
    result,
    ...(failure ? { failure } : {}),
    ...(packet.update ? { update: packet.update } : {}),
  } as const;
  const check = (digest: string, history: typeof events) => requireApprovedScope(history, digest);
  const event = recover
    ? (recoverTransition(
        root,
        {
          spec: id,
          issue: spec.issue,
          prev: tip,
          to: recover === 'test' ? 'validating' : 'implementing',
          ...(recover === 'test'
            ? { failure: 'test' as const, validatorAssignment: tip }
            : last.from === 'implementing'
              ? {}
              : { failure: 'implementation' as const }),
        },
        outcome,
        check,
      ).at(-1) as LedgerEvent)
    : transition(root, { ...outcome, prev: tip }, check);
  return { data: status(root, id), exitCode: event.to === 'blocked' ? 1 : 0 };
}

/** `modelsRoot` is the factory checkout whose models.yaml decides models (default: `root`). */
export function workflow(
  root: string,
  schemas: SchemaSet,
  command: Command,
  args: string[],
  modelsRoot = root,
) {
  const [id, ...rest] = args;
  if (!id || !/^SPEC-\d{3}$/.test(id)) throw new LedgerError('expected SPEC-NNN', 2);
  if (command === 'status') {
    options(rest, []);
    return { data: status(root, id), exitCode: 0 };
  }
  if (command === 'challenge' || command === 'approve') {
    if (rest.length > 0) throw new LedgerError(`usage: factory ${command} SPEC-NNN`, 2);
    if (command === 'challenge') {
      const { last, tip } = snapshot(root, id);
      if (last.to !== 'draft') throw new LedgerError('approval challenge requires a draft');
      return { data: challenge(root, schemas, id, last.issue, tip), exitCode: 0 };
    }
    if (!armed(root)) throw new LedgerError('factory is disarmed');
    snapshot(root, id);
    approve(root, schemas, id);
    return { data: status(root, id), exitCode: 0 };
  }
  if (!armed(root)) throw new LedgerError('factory is disarmed');

  if (command === 'new') {
    const [slug, ...flags] = rest;
    const values = options(flags, ['--title', '--milestone', '--issue']);
    const title = values.get('--title');
    const milestone = values.get('--milestone');
    const issue = values.get('--issue');
    if (!slug || !title || !milestone || !issue)
      throw new LedgerError(
        'usage: factory new SPEC-NNN <slug> --title <text> --milestone M<N> --issue <N>',
        2,
      );
    if (!/^\d+$/.test(issue)) throw new LedgerError('issue must be a positive integer');
    createDraft(root, schemas, id, { slug, title, milestone, issue: Number(issue) });
    return { data: status(root, id), exitCode: 0 };
  }
  if (command === 'next') {
    const escalate = rest.includes('--escalate');
    if (rest.filter((arg) => arg === '--escalate').length > 1)
      throw new LedgerError('--escalate given twice', 2);
    const values = options(
      rest.filter((arg) => arg !== '--escalate'),
      ['--rail', '--recover'],
    );
    const rail = values.get('--rail');
    if (rail !== undefined && rail !== 'claude' && rail !== 'openai')
      throw new LedgerError('--rail must be claude or openai', 2);
    const recover = values.get('--recover');
    if (recover !== undefined && recover !== 'test' && recover !== 'implementation')
      throw new LedgerError('--recover must be test or implementation', 2);
    if (escalate && recover !== 'test')
      throw new LedgerError('--escalate requires --recover test', 2);
    return { data: next(root, schemas, id, rail, recover, escalate, modelsRoot), exitCode: 0 };
  }
  const failure = options(rest, ['--failure']).get('--failure');
  if (failure !== undefined && failure !== 'implementation' && failure !== 'test')
    throw new LedgerError('--failure must be implementation or test', 2);
  return submit(root, schemas, id, failure, modelsRoot);
}
