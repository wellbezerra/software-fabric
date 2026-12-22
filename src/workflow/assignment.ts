import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { SchemaSet } from '../contracts/index.ts';
import {
  activeUpdate,
  LedgerError,
  type LedgerEvent,
  type UpdateEvidence,
} from '../ledger/index.ts';
import { checkModelsText, getModel } from '../models/index.ts';
import { acceptance, expectedPaths, protectedPath, publicContracts } from './paths.ts';
import { exists, git, read, type readSpec, rejectSymlinks } from './repository.ts';

export type Rail = 'claude' | 'openai';
export type Recovery = 'test' | 'implementation';
export type WorkRole = 'implementer' | 'validator' | 'pr-reviewer';
export interface Packet {
  schema: 'packet.v1';
  spec: string;
  issue: number;
  role: WorkRole;
  rail: Rail;
  model: string;
  base_sha: string;
  reads: string[];
  writes: string[];
  result_path: string;
  /** Set on a recovery assignment of a blocked spec. */
  recover?: Recovery;
  /** Set when a test recovery uses the rail's large tier model (SPEC-033). */
  escalated?: boolean;
  /** Set on the assignment of an update: merge this develop head and resolve these files. */
  update?: UpdateEvidence;
}

/** The update the implementer of the current `implementing` state carries, if any. */
export function updateOf(events: LedgerEvent[], last: LedgerEvent): UpdateEvidence | undefined {
  return last.to === 'implementing' ? activeUpdate(events)?.update : undefined;
}

export function roleFor(event: LedgerEvent, recover?: Recovery): WorkRole {
  if (event.to === 'blocked' && recover) return recover === 'test' ? 'validator' : 'implementer';
  switch (event.to) {
    case 'approved':
    case 'implementing':
      return 'implementer';
    case 'validating':
      return 'validator';
    case 'reviewing':
      return 'pr-reviewer';
    default:
      throw new LedgerError(`cannot assign work in ${event.to}`);
  }
}

/** Why a recovery of the given class cannot start from this event; undefined when it can. */
export function recoveryProblem(event: LedgerEvent, recover: Recovery): string | undefined {
  if (event.to !== 'blocked')
    return `--recover requires a blocked spec; ${event.spec} is ${event.to}`;
  if (event.failure === 'budget')
    return `${event.spec} is blocked by its budget; only an owner raise recovers it`;
  if (event.failure && event.failure !== recover)
    return `${event.spec} is blocked as ${event.failure}; --recover ${recover} does not match`;
  if (event.from === 'implementing' && recover !== 'implementation')
    return `${event.spec} is blocked from implementing; only --recover implementation applies`;
}

/** The recovery class stored on the assignment at this tip, if any. */
function storedRecovery(
  root: string,
  spec: string,
  tip: string,
): { recover?: Recovery; escalated: boolean } {
  try {
    const value = JSON.parse(readFileSync(packetPath(root, spec, tip), 'utf8')) as {
      recover?: unknown;
      escalated?: unknown;
    };
    return {
      ...(value.recover === 'test' || value.recover === 'implementation'
        ? { recover: value.recover }
        : {}),
      escalated: value.escalated === true,
    };
  } catch {
    return { escalated: false };
  }
}

export function makePacket(
  root: string,
  schemas: SchemaSet,
  spec: ReturnType<typeof readSpec>,
  event: LedgerEvent,
  tip: string,
  sha: string,
  rail?: Rail,
  recoverClass?: Recovery,
  escalateRequested = false,
  modelsRoot = root,
  update?: UpdateEvidence,
): Packet {
  const stored =
    recoverClass === undefined && event.to === 'blocked'
      ? storedRecovery(root, event.spec, tip)
      : undefined;
  const recover = recoverClass ?? stored?.recover;
  const escalate = escalateRequested || (stored?.escalated ?? false);
  if (recover) {
    const problem = recoveryProblem(event, recover);
    if (problem) throw new LedgerError(problem);
  }
  const role = roleFor(event, recover);
  // Models come from the factory checkout, never from the spec worktree (SPEC-046).
  const path = join(modelsRoot, 'models.yaml');
  let text: string;
  try {
    text = read(path);
  } catch {
    throw new LedgerError(`${path}: cannot read the factory models.yaml`);
  }
  const { doc, problems } = checkModelsText(schemas, path, text);
  if (!doc || problems.length > 0) throw new LedgerError(problems.join('\n'));
  const selected = rail ?? doc.default_rail;
  if (escalate && recover !== 'test')
    throw new LedgerError('--escalate requires --recover test', 2);
  const tiers = Object.hasOwn(doc.rails, selected)
    ? (doc.rails[selected] as unknown as { tiers?: { large?: unknown } }).tiers
    : undefined;
  const large = typeof tiers?.large === 'string' ? tiers.large : null;
  const model = escalate ? large : getModel(doc, role, selected);
  if (!model || (selected !== 'claude' && selected !== 'openai'))
    throw new LedgerError('unknown model rail', 2);
  const readable =
    role === 'validator'
      ? publicContracts(spec.text)
      : git(root, ['ls-tree', '-r', '-z', sha])
          .split('\0')
          .flatMap((record) => {
            const tab = record.indexOf('\t');
            const file = record.slice(tab + 1);
            return /^100(?:644|755) blob /.test(record) && !protectedPath(file) ? [file] : [];
          });
  const packet: Packet = {
    schema: 'packet.v1',
    spec: event.spec,
    issue: spec.issue,
    role,
    rail: selected,
    model,
    base_sha: sha,
    reads: [...new Set([spec.path, ...readable])],
    writes:
      role === 'implementer'
        ? update
          ? [...update.files]
          : expectedPaths(spec.text)
        : role === 'validator'
          ? [`${acceptance}/${event.spec}/**`]
          : [],
    result_path: `.factory/results/${event.spec}/${tip}.json`,
    ...(recover ? { recover } : {}),
    ...(escalate ? { escalated: true } : {}),
    ...(update && role === 'implementer'
      ? { update: { develop_sha: update.develop_sha, files: [...update.files] } }
      : {}),
  };
  if (!schemas.get('packet.v1')?.(packet)) throw new LedgerError('invalid assignment packet');
  return packet;
}

/** The packet the factory would issue again for a stored one, with models from `modelsRoot`. */
export function reissue(
  root: string,
  schemas: SchemaSet,
  spec: ReturnType<typeof readSpec>,
  event: LedgerEvent,
  tip: string,
  stored: Packet,
  modelsRoot = root,
  update?: UpdateEvidence,
): Packet {
  const { base_sha: sha, rail } = stored;
  return makePacket(
    root,
    schemas,
    spec,
    event,
    tip,
    sha,
    rail,
    undefined,
    false,
    modelsRoot,
    update,
  );
}

export function packetPath(root: string, id: string, tip: string): string {
  return join(root, '.factory/packets', id, `${tip}.json`);
}

export function json(path: string): unknown {
  const raw = read(path);
  try {
    return JSON.parse(raw);
  } catch {
    throw new LedgerError(`${path}: malformed JSON`);
  }
}

function digest(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function loadPacket(schemas: SchemaSet, path: string): Packet {
  if (!exists(path)) throw new LedgerError('no assignment at the current ledger tip');
  const value = json(path);
  if (!schemas.get('packet.v1')?.(value)) throw new LedgerError('invalid stored assignment');
  if (!exists(`${path}.sha256`) || read(`${path}.sha256`) !== digest(JSON.stringify(value)))
    throw new LedgerError('conflicting stored assignment');
  return value as Packet;
}

export function checkPacket(packet: Packet, expected: Packet): void {
  if (!isDeepStrictEqual(packet, expected)) throw new LedgerError('conflicting stored assignment');
}

export function savePacket(schemas: SchemaSet, path: string, packet: Packet, root: string): void {
  const results = dirname(join(root, packet.result_path));
  rejectSymlinks(path);
  rejectSymlinks(results);
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  try {
    mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new LedgerError('assignment is locked');
    throw error;
  }
  try {
    if (exists(path)) {
      checkPacket(loadPacket(schemas, path), packet);
      return;
    }
    const raw = JSON.stringify(packet);
    mkdirSync(results, { recursive: true });
    if (exists(join(root, packet.result_path)))
      throw new LedgerError('result exists before assignment');
    const receipt = `${path}.sha256`;
    if (exists(receipt)) throw new LedgerError('conflicting assignment receipt');
    const draftPacket = join(lock, 'packet');
    const draftReceipt = join(lock, 'receipt');
    writeFileSync(draftPacket, `${raw}\n`, { flag: 'wx', mode: 0o600, flush: true });
    writeFileSync(draftReceipt, digest(raw), { flag: 'wx', mode: 0o600, flush: true });
    linkSync(draftReceipt, receipt);
    try {
      linkSync(draftPacket, path);
    } catch (error) {
      rmSync(receipt);
      throw error;
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
