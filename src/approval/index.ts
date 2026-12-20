import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError, transition } from '../ledger/index.ts';
import { git, readSpec } from '../workflow/repository.ts';
import {
  type ApprovalChallenge,
  type ApprovalScope,
  lifetime,
  publicKey,
  readToken,
  unixSeconds,
  verifyToken,
} from './token.ts';

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function envPath(path: string): boolean {
  return path.split(sep).some((part) => part.startsWith('.env'));
}

export function ownerKey(root: string) {
  const path = process.env.FACTORY_OWNER_PUBLIC_KEY;
  if (!path || !isAbsolute(path) || envPath(path))
    throw new LedgerError(
      'set FACTORY_OWNER_PUBLIC_KEY to an absolute external public key path',
      2,
    );
  let pem: string;
  try {
    const checkout = realpathSync(git(root, ['rev-parse', '--show-toplevel']).trimEnd());
    const resolved = realpathSync(path);
    if (inside(checkout, path) || inside(checkout, resolved) || envPath(resolved))
      throw new Error('invalid key location');
    const info = statSync(resolved);
    if (!info.isFile() || info.size > 4096) throw new Error('invalid key file');
    pem = readFileSync(resolved, 'utf8');
  } catch {
    throw new LedgerError('cannot load external owner public key', 2);
  }
  return publicKey(pem);
}

function scope(
  root: string,
  schemas: SchemaSet,
  id: string,
  issue: number,
  tip: string,
): ApprovalScope {
  const spec = readSpec(root, schemas, id);
  if (spec.issue !== issue)
    throw new LedgerError('approval requires matching spec and ledger issue');
  return {
    schema: 'approval.v1',
    spec: id,
    issue,
    tip,
    digest: spec.digest,
    protected_paths: spec.protectedPaths,
  };
}

export function challenge(
  root: string,
  schemas: SchemaSet,
  id: string,
  issue: number,
  tip: string,
): ApprovalChallenge {
  return {
    ...scope(root, schemas, id, issue, tip),
    nonce: randomBytes(32).toString('hex'),
    expires: unixSeconds() + lifetime,
  };
}

export function approve(root: string, schemas: SchemaSet, id: string): void {
  const { nonce: _nonce, expires, ...signedScope } = verifyToken(readToken(0), ownerKey(root));
  if (signedScope.spec !== id) throw new LedgerError('approval token has the wrong spec');
  const { issue, tip } = signedScope;
  transition(
    root,
    { spec: id, issue, prev: tip, to: 'approved', internal: true },
    (digest, events) => {
      const currentTime = unixSeconds();
      if (expires <= currentTime || expires > currentTime + lifetime)
        throw new LedgerError('approval token is outside its validity window');
      if (
        events.at(-1)?.to !== 'draft' ||
        digest !== signedScope.digest ||
        !isDeepStrictEqual(scope(root, schemas, id, issue, tip), signedScope)
      )
        throw new LedgerError('approval token does not match the current draft');
    },
  );
}
