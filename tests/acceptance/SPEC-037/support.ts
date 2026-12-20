// SPEC-037 black-box harness. Each fixture is an isolated Git repository in the temp directory
// driven only through `node scripts/factory.ts` and Git. It never reads the implementation.
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

export const repoRoot = resolve(import.meta.dirname, '../../..');
export const factoryScript = join(repoRoot, 'scripts/factory.ts');

/** Canonical checkpoint fields, in output order (spec: Contracts and interfaces). */
export const FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
export type Field = (typeof FIELDS)[number];
export type Projection = Record<Field, unknown>;

export const SPEC = 'SPEC-937';
export const SLUG = 'checkpoint-fixture';
export const ISSUE = 4242;
export const BRANCH = `spec/937-${SLUG}`;
export const LEDGER = `docs/ledger/${SPEC}.jsonl`;
export const CHECKPOINT = `docs/checkpoints/${SPEC}.json`;
export const SPEC_FILE = `docs/specs/${SPEC}-${SLUG}.md`;
export const SENTINEL = 'SENTINEL-937-private-note-must-not-leak';

const GIT_ENV: Record<string, string> = {
  GIT_AUTHOR_NAME: 'Fixture Owner',
  GIT_AUTHOR_EMAIL: 'owner@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Owner',
  GIT_COMMITTER_EMAIL: 'owner@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
};

const SPEC_TEXT = `---
id: ${SPEC}
title: "Checkpoint fixture"
milestone: M4
issue: ${ISSUE}
kind: factory
risk: low
protected_paths: []
flags: []
depends_on: []
deferred_proofs: []
budget: default
---

# ${SPEC}: Checkpoint fixture

## Objective

Drive one fixture spec through the factory.

## Context

Used only by the SPEC-037 acceptance suite.

## Domain rules

- None.

## Acceptance criteria

### AC1: Fixture

- Given a fixture
- When it runs
- Then it passes
- layer: integration
- proof: run it

## Contracts and interfaces

- None.

## Expected files

- \`src/**\`

## Non-goals

- None.

## Docs impact

None.
`;

export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function tempDir(label: string): string {
  return mkdtempSync(join(tmpdir(), `spec037-${label}-`));
}

function toRun(r: SpawnSyncReturns<string>): Run {
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export class Repo {
  dir = '';
  keyDir = '';
  pub = '';
  key!: KeyObject;
  stamp = 0;

  static create(label: string): Repo {
    const fx = new Repo();
    fx.dir = tempDir(label);
    fx.keyDir = tempDir(`${label}-key`);
    const pair = generateKeyPairSync('ed25519');
    fx.key = pair.privateKey;
    fx.pub = join(fx.keyDir, 'owner.pub.pem');
    writeFileSync(fx.pub, pair.publicKey.export({ type: 'spki', format: 'pem' }));
    fx.gitOk('init', '-q', '-b', 'develop');
    fx.write('factory.yaml', 'armed: true\n');
    fx.write('.gitignore', '.factory/\nnode_modules/\n');
    fx.write(
      'package.json',
      `${JSON.stringify({
        name: 'spec037-fixture',
        private: true,
        type: 'module',
        scripts: { 'gate:fast': 'node -e 0', 'gate:full': 'node -e 0' },
      })}\n`,
    );
    for (const p of ['schemas', 'models.yaml', 'docs/specs/TEMPLATE.md']) {
      cpSync(join(repoRoot, p), join(fx.dir, p), { recursive: true });
    }
    // A validator below the top tier, so a recovery round can escalate to a different model.
    const models = fx.read('models.yaml');
    const lowered = models.replace(
      /( {4}validator:\n {6}model: )claude-opus-5-5/,
      '$1claude-haiku-5-5',
    );
    if (lowered === models) throw new Error('fixture: claude validator model not found');
    fx.write('models.yaml', lowered);
    return fx;
  }

  /** An independent copy of the whole repository, working tree and .git included. */
  copy(label: string): Repo {
    const fx = new Repo();
    fx.dir = tempDir(label);
    cpSync(this.dir, fx.dir, { recursive: true, verbatimSymlinks: true });
    fx.keyDir = tempDir(`${label}-key`);
    fx.pub = join(fx.keyDir, 'owner.pub.pem');
    cpSync(this.pub, fx.pub);
    fx.key = this.key;
    return fx;
  }

  cleanup(): void {
    rmSync(this.dir, { recursive: true, force: true });
    rmSync(this.keyDir, { recursive: true, force: true });
  }

  path(rel: string): string {
    return join(this.dir, rel);
  }

  write(rel: string, content: string): void {
    mkdirSync(dirname(this.path(rel)), { recursive: true });
    writeFileSync(this.path(rel), content);
  }

  read(rel: string): string {
    return readFileSync(this.path(rel), 'utf8');
  }

  readOrNull(rel: string): string | null {
    return existsSync(this.path(rel)) ? this.read(rel) : null;
  }

  lines(): string[] {
    return this.read(LEDGER)
      .split('\n')
      .filter((l) => l.length > 0);
  }

  git(...args: string[]): Run {
    return toRun(
      spawnSync('git', args, {
        cwd: this.dir,
        encoding: 'utf8',
        env: { ...process.env, ...GIT_ENV },
      }),
    );
  }

  gitOk(...args: string[]): string {
    const r = this.git(...args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} exited ${r.status}: ${r.stderr}`);
    return r.stdout.trim();
  }

  head(): string {
    return this.gitOk('rev-parse', 'HEAD');
  }

  factory(args: string[], input?: string): Run {
    return toRun(
      spawnSync(process.execPath, [factoryScript, ...args], {
        cwd: this.dir,
        encoding: 'utf8',
        input,
        env: { ...process.env, ...GIT_ENV, FACTORY_OWNER_PUBLIC_KEY: this.pub },
      }),
    );
  }

  ok(args: string[], input?: string): Run {
    const r = this.factory(args, input);
    if (r.status !== 0) {
      throw new Error(`factory ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
    }
    return r;
  }

  context(...extra: string[]): Run {
    return this.factory(['context', SPEC, ...extra]);
  }

  status(): Record<string, unknown> {
    return JSON.parse(this.ok(['status', SPEC]).stdout) as Record<string, unknown>;
  }

  draft(): void {
    this.ok([
      'new',
      SPEC,
      SLUG,
      '--title',
      'Checkpoint fixture',
      '--milestone',
      'M4',
      '--issue',
      String(ISSUE),
    ]);
    this.write(SPEC_FILE, SPEC_TEXT);
  }

  /** The owner signs the challenge; returns the approve run without asserting its status. */
  tryApprove(): Run {
    const challenge = this.ok(['challenge', SPEC]).stdout.replace(/\n$/, '');
    const bytes = Buffer.from(challenge, 'utf8');
    const token = `${bytes.toString('base64url')}.${sign(null, bytes, this.key).toString('base64url')}`;
    return this.factory(['approve', SPEC], token);
  }

  /** Commit the base (ledger and checkpoint stay untracked) and switch to the spec branch. */
  branch(): void {
    this.gitOk('add', '-A', '--', '.', ':!docs/ledger', ':!docs/checkpoints');
    this.gitOk('commit', '-q', '--no-verify', '-m', 'chore(fixture): base');
    this.gitOk('checkout', '-q', '-b', BRANCH);
  }

  next(...extra: string[]): Record<string, unknown> {
    return JSON.parse(this.ok(['next', SPEC, ...extra]).stdout) as Record<string, unknown>;
  }

  result(packet: Record<string, unknown>, body: Record<string, unknown>): void {
    const result = {
      schema: 'result.v1',
      spec: SPEC,
      role: packet.role,
      model: packet.model,
      tool: 'claude',
      head_sha: this.head(),
      started_at: '2026-12-20T09:00:00Z',
      duration_ms: 500,
      ...body,
    };
    this.write(String(packet.result_path), `${JSON.stringify(result)}\n`);
  }

  /** Implementer commits inside Expected files and writes a READY result; does not submit. */
  prepareImplementer(notes: string): void {
    const packet = this.next();
    this.stamp += 1;
    this.write('src/feature.ts', `export const value = ${this.stamp};\n`);
    this.gitOk('add', 'src/feature.ts');
    this.gitOk('commit', '-q', '--no-verify', '-m', 'feat(fixture): add feature');
    this.result(packet, {
      status: 'READY',
      files: ['src/feature.ts'],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
      notes,
    });
  }

  /** Validator commits an acceptance file, writes the verdict and submits. */
  validate(verdict: 'VALIDATED' | 'REJECTED', nextArgs: string[] = []): Run {
    const packet = this.next(...nextArgs);
    this.stamp += 1;
    const rel = `tests/acceptance/${SPEC}/ac1-${this.stamp}.test.ts`;
    this.write(rel, '// fixture acceptance test\n');
    this.gitOk('add', rel);
    this.gitOk('commit', '-q', '--no-verify', '-m', `test(${SPEC}): add acceptance test`);
    const pass = verdict === 'VALIDATED';
    this.result(packet, {
      verdict,
      criteria: [
        pass
          ? { id: 'AC1', status: 'pass', duration_ms: 5 }
          : {
              id: 'AC1',
              status: 'fail',
              duration_ms: 5,
              evidence: { command: 'npm run test:acceptance', exit_code: 1, output: 'failed' },
            },
      ],
    });
    return this.factory(['submit', SPEC]);
  }
}

/** Every file under root except .git, as relative path -> content (base64) or kind marker. */
export function tree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (dir === root && name === '.git') continue;
      const p = join(dir, name);
      const st = lstatSync(p);
      const rel = relative(root, p);
      if (st.isSymbolicLink()) out.set(rel, 'symlink');
      else if (st.isDirectory()) {
        out.set(`${rel}/`, 'dir');
        walk(p);
      } else out.set(rel, readFileSync(p).toString('base64'));
    }
  };
  walk(root);
  return out;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Independent projection of ledger text: verify the prev-hash chain, then take spec, issue, the
 * last `to` and ts, the hash of the last line as tip, and the latest round recorded.
 */
export function project(text: string): Projection {
  const lines = text.split('\n').filter((l) => l.length > 0);
  if (lines.length === 0) throw new Error('empty ledger');
  let prev: string | null = null;
  let round: number | null = null;
  let last: Record<string, unknown> = {};
  for (const l of lines) {
    const ev = JSON.parse(l) as Record<string, unknown>;
    if (ev.prev !== prev) throw new Error('broken chain');
    prev = sha256(l);
    if (typeof ev.round === 'number') round = ev.round;
    last = ev;
  }
  return {
    schema: 'checkpoint.v1',
    spec: last.spec,
    issue: last.issue,
    state: last.to,
    tip: prev,
    round,
    ts: last.ts,
  };
}

/** Projection of the first n lines of a ledger (a verified prefix). */
export function projectPrefix(text: string, n: number): Projection {
  const lines = text.split('\n').filter((l) => l.length > 0);
  return project(`${lines.slice(0, n).join('\n')}\n`);
}

/** The canonical compact line for the given fields, in canonical order, with LF. */
export function canonical(p: Projection, fields: readonly Field[] = FIELDS): string {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) if (fields.includes(f)) out[f] = p[f];
  return `${JSON.stringify(out)}\n`;
}
