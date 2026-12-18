import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError, type LedgerEvent } from '../ledger/index.ts';
import { checkModelsText, getModel } from '../models/index.ts';
import { acceptance, expectedPaths, protectedPath, publicContracts } from './paths.ts';
import { exists, git, read, type readSpec, rejectSymlinks } from './repository.ts';

export type Rail = 'claude' | 'openai';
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
}

export function roleFor(event: LedgerEvent): WorkRole {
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

export function makePacket(
  root: string,
  schemas: SchemaSet,
  spec: ReturnType<typeof readSpec>,
  event: LedgerEvent,
  tip: string,
  sha: string,
  rail?: Rail,
): Packet {
  const role = roleFor(event);
  const path = join(root, 'models.yaml');
  const { doc, problems } = checkModelsText(schemas, path, read(path));
  if (!doc || problems.length > 0) throw new LedgerError(problems.join('\n'));
  const selected = rail ?? doc.default_rail;
  const model = getModel(doc, role, selected);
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
        ? expectedPaths(spec.text)
        : role === 'validator'
          ? [`${acceptance}/${event.spec}/**`]
          : [],
    result_path: `.factory/results/${event.spec}/${tip}.json`,
  };
  if (!schemas.get('packet.v1')?.(packet)) throw new LedgerError('invalid assignment packet');
  return packet;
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
