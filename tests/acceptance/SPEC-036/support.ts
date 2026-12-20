// Black-box harness for SPEC-036: every fixture is an isolated Git repository in the temp
// directory, driven only through `node scripts/factory.ts`. Nothing here reads the implementation.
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
export const FIELDS = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;
export type Field = (typeof FIELDS)[number];

export const SPEC = 'SPEC-901';
export const SLUG = 'fixture-spec';
export const ISSUE = 77;
export const ledgerRel = `docs/ledger/${SPEC}.jsonl`;
export const checkpointRel = `docs/checkpoints/${SPEC}.json`;
export const specRel = `docs/specs/${SPEC}-${SLUG}.md`;
export const SENTINEL = 'SENTINEL-c0ffee-do-not-leak-7f3a';

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Fixture Owner',
  GIT_AUTHOR_EMAIL: 'owner@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Owner',
  GIT_COMMITTER_EMAIL: 'owner@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
};

export const SPEC_TEXT = `---
id: ${SPEC}
title: "Fixture spec"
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

# ${SPEC}: Fixture spec

## Objective

Exercise the factory in an isolated fixture.

## Context

A fixture spec used only by the SPEC-036 acceptance suite.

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
  return mkdtempSync(join(tmpdir(), `spec036-${label}-`));
}

function toRun(r: SpawnSyncReturns<string>): Run {
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export class Fixture {
  readonly dir: string;
  private readonly keyDir: string;
  private readonly pubPath: string;
  private readonly privateKey: KeyObject;

  constructor(label: string) {
    this.dir = tempDir(label);
    this.keyDir = tempDir(`${label}-key`);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.privateKey = privateKey;
    this.pubPath = join(this.keyDir, 'owner.pub.pem');
    writeFileSync(this.pubPath, publicKey.export({ type: 'spki', format: 'pem' }));
    this.git('init', '-q', '-b', 'develop');
    this.write('factory.yaml', 'armed: true\n');
    this.write('.gitignore', '.factory/\nnode_modules/\n');
    this.write(
      'package.json',
      `${JSON.stringify(
        {
          name: 'spec036-fixture',
          version: '0.0.0',
          private: true,
          type: 'module',
          scripts: { 'gate:fast': 'node -e 0', 'gate:full': 'node -e 0' },
        },
        null,
        2,
      )}\n`,
    );
    for (const p of ['schemas', 'models.yaml', 'docs/specs/TEMPLATE.md']) {
      cpSync(join(repoRoot, p), join(this.dir, p), { recursive: true });
    }
    // A validator below the top tier, so a recovery round can escalate to a different model.
    const models = this.read('models.yaml');
    const lowered = models.replace(
      /( {4}validator:\n {6}model: )claude-opus-5-5/,
      '$1claude-haiku-5-5',
    );
    if (lowered === models) throw new Error('fixture: claude validator model not found');
    this.write('models.yaml', lowered);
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

  git(...args: string[]): Run {
    const r = toRun(
      spawnSync('git', args, {
        cwd: this.dir,
        encoding: 'utf8',
        env: { ...process.env, ...GIT_ENV },
      }),
    );
    return r;
  }

  gitOk(...args: string[]): string {
    const r = this.git(...args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  }

  factory(args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Run {
    return toRun(
      spawnSync(process.execPath, [factoryScript, ...args], {
        cwd: this.dir,
        encoding: 'utf8',
        input: opts.input,
        env: { ...process.env, ...GIT_ENV, ...opts.env },
      }),
    );
  }

  must(args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Run {
    const r = this.factory(args, opts);
    if (r.status !== 0) {
      throw new Error(`factory ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
    }
    return r;
  }

  /** `context SPEC-901 [extra...]`. */
  context(extra: string[] = []): Run {
    return this.factory(['context', SPEC, ...extra]);
  }

  /** An independent copy of this repository (working tree and .git) for one test case. */
  clone(label: string): Fixture {
    const copy = Object.create(Fixture.prototype) as Fixture;
    const dir = tempDir(label);
    cpSync(this.dir, dir, { recursive: true, verbatimSymlinks: true });
    const keyDir = tempDir(`${label}-key`);
    const pubPath = join(keyDir, 'owner.pub.pem');
    cpSync(this.pubPath, pubPath);
    Object.assign(copy, { dir, keyDir, pubPath, privateKey: this.privateKey });
    return copy;
  }

  ledgerLines(): string[] {
    return this.read(ledgerRel)
      .split('\n')
      .filter((l) => l.length > 0);
  }

  /** `new` then overwrite the draft with a complete spec. */
  createDraft(): Run {
    const r = this.must([
      'new',
      SPEC,
      SLUG,
      '--title',
      'Fixture spec',
      '--milestone',
      'M4',
      '--issue',
      String(ISSUE),
    ]);
    this.write(specRel, SPEC_TEXT);
    return r;
  }

  ownerEnv(): Record<string, string> {
    return { FACTORY_OWNER_PUBLIC_KEY: this.pubPath };
  }

  approve(): Run {
    const challenge = this.must(['challenge', SPEC]).stdout.replace(/\n$/, '');
    const bytes = Buffer.from(challenge, 'utf8');
    const token = `${bytes.toString('base64url')}.${sign(null, bytes, this.privateKey).toString('base64url')}`;
    return this.must(['approve', SPEC], {
      input: token,
      env: { FACTORY_OWNER_PUBLIC_KEY: this.pubPath },
    });
  }

  /**
   * Commit the base and switch to the spec branch, as a spec checkout looks before `next`.
   * The ledger and the checkpoint stay untracked: they are local to the factory.
   */
  startBranch(): void {
    this.gitOk('add', '-A', '--', '.', ':!docs/ledger', ':!docs/checkpoints');
    this.gitOk('commit', '-q', '--no-verify', '-m', 'chore(fixture): base');
    this.gitOk('checkout', '-q', '-b', `spec/901-${SLUG}`);
  }

  head(): string {
    return this.gitOk('rev-parse', 'HEAD');
  }

  packet(args: string[] = []): Record<string, unknown> {
    return JSON.parse(this.must(['next', SPEC, ...args]).stdout) as Record<string, unknown>;
  }

  writeResult(packet: Record<string, unknown>, body: Record<string, unknown>): void {
    const result = {
      schema: 'result.v1',
      spec: SPEC,
      role: packet.role,
      model: packet.model,
      tool: 'claude',
      head_sha: this.head(),
      started_at: '2026-12-20T10:00:00Z',
      duration_ms: 1000,
      ...body,
    };
    this.write(String(packet.result_path), `${JSON.stringify(result, null, 2)}\n`);
  }

  /** Implementer round: commit inside the Expected files and hand in a READY result. */
  implement(notes = 'implemented'): Run {
    const packet = this.packet();
    this.write('src/feature.ts', `export const value = ${Date.now()};\n`);
    this.gitOk('add', 'src/feature.ts');
    this.gitOk('commit', '-q', '--no-verify', '-m', 'feat(fixture): add feature');
    this.writeResult(packet, {
      status: 'READY',
      files: ['src/feature.ts'],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
      notes,
    });
    return this.must(['submit', SPEC]);
  }

  /** Validator round: commit an acceptance file and hand in the given verdict. */
  validate(verdict: 'VALIDATED' | 'REJECTED', nextArgs: string[] = []): Run {
    const packet = this.packet(nextArgs);
    const rel = `tests/acceptance/${SPEC}/ac1-${Date.now()}.test.ts`;
    this.write(rel, '// fixture acceptance test\n');
    this.gitOk('add', rel);
    this.gitOk('commit', '-q', '--no-verify', '-m', `test(${SPEC}): add acceptance test`);
    const pass = verdict === 'VALIDATED';
    this.writeResult(packet, {
      verdict,
      criteria: [
        pass
          ? { id: 'AC1', status: 'pass', duration_ms: 10 }
          : {
              id: 'AC1',
              status: 'fail',
              duration_ms: 10,
              evidence: { command: 'npm run test:acceptance', exit_code: 1, output: 'fail' },
            },
      ],
    });
    return this.factory(['submit', SPEC]);
  }
}

/** Snapshot every file of a tree (except .git) as relative path -> bytes (or symlink marker). */
export function snapshotTree(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (dir === root && name === '.git') continue;
      const p = join(dir, name);
      const st = lstatSync(p);
      const rel = relative(root, p);
      if (st.isSymbolicLink()) out.set(rel, `symlink`);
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

/** Canonical compact line for the given fields, in canonical order. */
export function line(
  projection: Record<Field, unknown>,
  fields: readonly Field[] = FIELDS,
): string {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) if (fields.includes(f)) out[f] = projection[f];
  return `${JSON.stringify(out)}\n`;
}

/**
 * Independent projection of a ledger: check the SHA-256 chain, take spec, issue, state (`to`) and
 * ts from the last event, the tip as the hash of the last line, and the latest recorded round.
 */
export function projectLedger(text: string): Record<Field, unknown> {
  const lines = text.split('\n').filter((l) => l.length > 0);
  let prev: string | null = null;
  let round: number | null = null;
  let last: Record<string, unknown> = {};
  for (const line of lines) {
    const ev = JSON.parse(line) as Record<string, unknown>;
    if (ev.prev !== prev) throw new Error(`broken chain at ${line}`);
    prev = sha256(line);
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
