import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const repoRoot = resolve(import.meta.dirname, '../../..');
export const factoryScript = resolve(repoRoot, 'scripts/factory.ts');
export const specId = 'SPEC-036';
export const ledgerRel = `docs/ledger/${specId}.jsonl`;
export const checkpointRel = `docs/checkpoints/${specId}.json`;
export const canonicalFields = ['schema', 'spec', 'issue', 'state', 'tip', 'round', 'ts'] as const;

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export function runFactory(args: string[], cwd: string = repoRoot): CliResult {
  const result = spawnSync(process.execPath, [factoryScript, ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function runContext(args: string[], cwd: string = repoRoot): CliResult {
  return runFactory(['context', ...args], cwd);
}

/** A temp directory outside the repository, for fixtures that may be written to. */
export function tempDir(label: string): string {
  return mkdtempSync(join(tmpdir(), `spec036-${label}-`));
}

/**
 * A fresh git repository in a temp directory holding a copy of the SPEC-036 ledger,
 * so tests never touch the real ledger or checkpoint.
 */
export function fixtureWithLedger(label: string): string {
  const dir = tempDir(label);
  mkdirSync(join(dir, 'docs/ledger'), { recursive: true });
  cpSync(join(repoRoot, ledgerRel), join(dir, ledgerRel));
  // The verifier reads the spec and the schemas next to the ledger; copy them too.
  cpSync(join(repoRoot, 'docs/specs'), join(dir, 'docs/specs'), { recursive: true });
  cpSync(join(repoRoot, 'schemas'), join(dir, 'schemas'), { recursive: true });
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      },
    });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  };
  git('init', '-q');
  git('add', ledgerRel);
  git('commit', '-q', '-m', 'chore(fixture): add ledger');
  return dir;
}

export function readText(path: string): string {
  return readFileSync(path, 'utf8');
}
