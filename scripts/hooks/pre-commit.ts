import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectPrefixes, serialize } from '../../src/checkpoint/index.ts';
import {
  checkBranch,
  checkCheckpoints,
  checkFiles,
  type StagedFile,
} from '../../src/hooks/index.ts';
import { verifyHistory } from '../../src/ledger/index.ts';
import { report } from './report.ts';

function git(args: string[]): Buffer {
  return execFileSync('git', args, { maxBuffer: 256 * 1024 * 1024 });
}

const branchRun = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], {
  encoding: 'utf8',
});
const branch = branchRun.status === 0 ? branchRun.stdout.trim() : null;

const paths = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
  .toString('utf8')
  .split('\0')
  .filter((p) => p !== '');

const files: StagedFile[] = paths.map((path) => {
  const buffer = git(['show', `:${path}`]);
  return {
    path,
    size: buffer.length,
    content: buffer.includes(0) ? null : buffer.toString('utf8'),
  };
});

function expectedCheckpoint(spec: string): string[] | null {
  try {
    const { events } = verifyHistory(process.cwd(), spec);
    const bytes = readFileSync(join(process.cwd(), 'docs/ledger', `${spec}.jsonl`));
    return projectPrefixes(events, bytes).map(serialize);
  } catch {
    return null;
  }
}

process.exitCode = report([
  ...checkBranch(branch),
  ...checkFiles(files),
  ...checkCheckpoints(files, expectedCheckpoint),
]);
