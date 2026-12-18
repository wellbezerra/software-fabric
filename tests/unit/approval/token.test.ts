import { generateKeyPairSync, sign } from 'node:crypto';
import { expect, it } from 'vitest';
import { publicKey, verifyToken } from '../../../src/approval/token.ts';

const payload = {
  schema: 'approval.v1',
  spec: 'SPEC-010',
  issue: 13,
  tip: '1'.repeat(64),
  digest: '2'.repeat(64),
  protected_paths: ['z', 'a'],
  nonce: '3'.repeat(64),
  expires: 1234,
};

it('verifies the exact signed bytes and refuses padded encodings', () => {
  const pair = generateKeyPairSync('ed25519');
  const key = publicKey(pair.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  const bytes = Buffer.from(JSON.stringify(payload, null, 2));
  const body = bytes.toString('base64url');
  const signature = sign(null, bytes, pair.privateKey).toString('base64url');
  expect(verifyToken(`${body}.${signature}`, key)).toEqual(payload);
  expect(() => verifyToken(`${body}=.${signature}`, key)).toThrow('invalid owner approval token');
});

it('refuses unknown fields even when the owner signed them', () => {
  const pair = generateKeyPairSync('ed25519');
  const bytes = Buffer.from(JSON.stringify({ ...payload, additional: true }));
  const signature = sign(null, bytes, pair.privateKey).toString('base64url');
  expect(() => verifyToken(`${bytes.toString('base64url')}.${signature}`, pair.publicKey)).toThrow(
    'invalid owner approval token',
  );
});
