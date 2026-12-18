import { spawnSync } from 'node:child_process';

export function head(root: string): string {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const sha = result.stdout?.trim();
  if (result.status !== 0 || !sha || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('cannot capture git HEAD');
  }
  return sha;
}

export function clean(root: string, ledger: string): void {
  const result = spawnSync(
    'git',
    [
      'status',
      '--porcelain',
      '--untracked-files=all',
      '--',
      '.',
      `:(exclude,literal)${ledger}`,
      `:(exclude,literal)${ledger}.lock`,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.status !== 0 || result.stdout !== '')
    throw new Error('gate requires a clean checkout');
}

export function runGate(root: string, ledger: string, gate: string, sha: string): number {
  clean(root, ledger);
  if (head(root) !== sha) throw new Error('HEAD changed before gate');
  const result = spawnSync('npm', ['run', gate], { cwd: root, stdio: 'inherit' });
  if (result.status === null || result.error) throw new Error('missing gate exit code');
  if (head(root) !== sha) throw new Error('HEAD changed during gate');
  clean(root, ledger);
  return result.status;
}
