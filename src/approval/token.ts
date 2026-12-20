import { createPublicKey, type KeyObject, verify } from 'node:crypto';
import { readSync } from 'node:fs';
import type { BudgetChallenge } from '../budget/types.ts';
import { LedgerError } from '../ledger/index.ts';

export const lifetime = 900;
export const unixSeconds = () => Math.floor(Date.now() / 1000);

export interface ApprovalScope {
  schema: 'approval.v1';
  spec: string;
  issue: number;
  tip: string;
  digest: string;
  protected_paths: string[];
}

export interface ApprovalChallenge extends ApprovalScope {
  nonce: string;
  expires: number;
}

const maxTokenBytes = 80 * 1024;
const hex = /^[a-f0-9]{64}$/;

function invalid(): never {
  throw new LedgerError('invalid owner approval token');
}

export function readToken(fd: number): string {
  const bytes = Buffer.alloc(maxTokenBytes + 1);
  let length = 0;
  while (length < bytes.length) {
    let count: number;
    try {
      count = readSync(fd, bytes, length, bytes.length - length, null);
    } catch {
      throw new LedgerError('cannot read owner approval from stdin', 2);
    }
    if (count === 0) break;
    length += count;
  }
  if (length > maxTokenBytes) invalid();
  return bytes
    .subarray(0, length)
    .toString('latin1')
    .replace(/\r?\n$/, '');
}

function decode(segment: string | undefined): Buffer {
  if (!segment || /[^A-Za-z0-9_-]/.test(segment)) invalid();
  const bytes = Buffer.from(segment, 'base64url');
  if (bytes.toString('base64url') !== segment) invalid();
  return bytes;
}

export function publicKey(pem: string): KeyObject {
  try {
    if (
      !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(pem)
    )
      throw new Error('invalid PEM');
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('invalid key type');
    return key;
  } catch {
    throw new LedgerError('invalid owner public key', 2);
  }
}

function open(token: string, key: KeyObject): Record<string, unknown> {
  if (token.length > maxTokenBytes) invalid();
  const segments = token.split('.');
  if (segments.length !== 2) invalid();
  const payload = decode(segments[0]);
  const signature = decode(segments[1]);
  if (signature.length !== 64 || !verify(null, payload, key, signature)) invalid();
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload));
  } catch {
    invalid();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Verifies the signature and shape of a `budget.v1` raise token. Throws on any defect. */
export function verifyRaiseToken(token: string, key: KeyObject): BudgetChallenge {
  const fields = open(token, key);
  const { schema, spec, issue, tip, spend_usd, ceiling_usd, raise_usd, nonce, expires } = fields;
  if (
    Object.keys(fields).length !== 9 ||
    schema !== 'budget.v1' ||
    typeof spec !== 'string' ||
    !/^SPEC-\d{3}$/.test(spec) ||
    typeof issue !== 'number' ||
    !Number.isSafeInteger(issue) ||
    issue < 1 ||
    typeof tip !== 'string' ||
    !hex.test(tip) ||
    typeof spend_usd !== 'number' ||
    !Number.isFinite(spend_usd) ||
    spend_usd < 0 ||
    !positive(ceiling_usd) ||
    !positive(raise_usd) ||
    typeof nonce !== 'string' ||
    !hex.test(nonce) ||
    typeof expires !== 'number' ||
    !Number.isSafeInteger(expires)
  )
    invalid();
  return { schema, spec, issue, tip, spend_usd, ceiling_usd, raise_usd, nonce, expires };
}

export function verifyToken(token: string, key: KeyObject): ApprovalChallenge {
  const fields = open(token, key);
  const { schema, spec, issue, tip, digest, protected_paths, nonce, expires } = fields;
  if (
    Object.keys(fields).length !== 8 ||
    schema !== 'approval.v1' ||
    typeof spec !== 'string' ||
    !/^SPEC-\d{3}$/.test(spec) ||
    typeof issue !== 'number' ||
    !Number.isSafeInteger(issue) ||
    issue < 1 ||
    typeof tip !== 'string' ||
    !hex.test(tip) ||
    typeof digest !== 'string' ||
    !hex.test(digest) ||
    !Array.isArray(protected_paths) ||
    !protected_paths.every((path) => typeof path === 'string') ||
    typeof nonce !== 'string' ||
    !hex.test(nonce) ||
    typeof expires !== 'number' ||
    !Number.isSafeInteger(expires)
  )
    invalid();
  return { schema, spec, issue, tip, digest, protected_paths, nonce, expires };
}
