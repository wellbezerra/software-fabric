import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
export const SPEC = 'SPEC-019';
export const SLUG = 'checkpoint-context';
export const DRAFT = `docs/specs/${SPEC}-${SLUG}.md`;
/** docs/contracts.md: one event per line of docs/ledger/SPEC-NNN.jsonl. */
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
/** docs/contracts.md: the checkpoint file the factory publishes after each transition. */
export const CHECKPOINT = `docs/checkpoints/${SPEC}.json`;
export const CANONICAL_FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'];

export interface Fixture {
  root: string;
  publicKeyPath: string;
  privateKey: KeyObject;
  cleanup: () => void;
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Copies the factory into a temporary git repository with a fresh owner key pair. */
export function makeFixture(armed: boolean): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'spec019-'));
  for (const entry of [
    'scripts',
    'src',
    'schemas',
    'models.yaml',
    'package.json',
    'tsconfig.json',
  ]) {
    cpSync(join(repo, entry), join(root, entry), { recursive: true });
  }
  cpSync(join(repo, 'docs'), join(root, 'docs'), { recursive: true });
  rmSync(join(root, 'docs/ledger'), { recursive: true, force: true });
  rmSync(join(root, 'docs/checkpoints'), { recursive: true, force: true });
  rmSync(join(root, DRAFT), { force: true });
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'dir');
  writeFileSync(join(root, 'factory.yaml'), `armed: ${armed}\n`);
  writeFileSync(join(root, 'README.md'), '# fixture\n');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPath = join(root, '..', `${root.split('/').pop()}-owner.pem`);
  writeFileSync(publicKeyPath, publicKey.export({ type: 'spki', format: 'pem' }).toString());
  git(root, ['init', '-q', '-b', 'spec/019-checkpoint-context']);
  git(root, ['config', 'user.name', 'acceptance']);
  git(root, ['config', 'user.email', 'acceptance@example.invalid']);
  git(root, ['add', 'factory.yaml', 'README.md']);
  git(root, ['commit', '-q', '-m', 'chore: fixture base']);
  return {
    root,
    publicKeyPath,
    privateKey,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(publicKeyPath, { force: true });
    },
  };
}

export function git(cwd: string, args: string[]): string {
  const out = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${out.stderr}`);
  return out.stdout;
}

/** Runs the factory CLI from a fixture repository, passing the owner public key in its environment. */
export function factory(fx: Fixture, args: string[], input?: string): RunResult {
  const out = spawnSync(process.execPath, ['scripts/factory.ts', ...args], {
    cwd: fx.root,
    encoding: 'utf8',
    input,
    env: { ...process.env, FACTORY_OWNER_PUBLIC_KEY: fx.publicKeyPath },
  });
  return { status: out.status, stdout: out.stdout, stderr: out.stderr };
}

/** Creates the spec's draft and its first ledger event. */
export function newSpec(fx: Fixture): RunResult {
  return factory(fx, [
    'new',
    SPEC,
    SLUG,
    '--title',
    'Checkpoint per transition',
    '--milestone',
    'M4',
    '--issue',
    '25',
  ]);
}

/** Signs the challenge printed by the factory, as the external owner signer does. */
export function ownerToken(fx: Fixture): string {
  const challenge = factory(fx, ['challenge', SPEC]);
  if (challenge.status !== 0) throw new Error(`challenge failed: ${challenge.stderr}`);
  let bytes = Buffer.from(challenge.stdout, 'utf8');
  if (bytes.at(-1) === 0x0a) bytes = bytes.subarray(0, -1);
  const signature = sign(null, bytes, fx.privateKey);
  return `${bytes.toString('base64url')}.${signature.toString('base64url')}`;
}

export function approve(fx: Fixture): RunResult {
  return factory(fx, ['approve', SPEC], `${ownerToken(fx)}\n`);
}

export function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Maps every file under the repository (except .git) to its content digest. */
export function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.name === '.git' || name.name === 'node_modules') continue;
      if (name.isDirectory()) walk(path);
      else if (name.isFile()) files[path.slice(root.length + 1)] = sha256(path);
    }
  };
  walk(root);
  return files;
}

export function checkpointExists(fx: Fixture): boolean {
  return existsSync(join(fx.root, CHECKPOINT));
}

/** Parses the single JSON object that `status` prints. */
export function statusOf(fx: Fixture): { state: string; tip: string; round: number | null } {
  const out = factory(fx, ['status', SPEC]);
  if (out.status !== 0) throw new Error(`status failed: ${out.stderr}`);
  return JSON.parse(out.stdout);
}
