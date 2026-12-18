// The commit checks without git hooks, for the CI:
//   node scripts/hooks/check-commit.ts --message <file> --files <path>...
import { readFileSync } from 'node:fs';
import { checkFiles, checkMessage, type StagedFile } from '../../src/hooks/index.ts';
import { report } from './report.ts';

const args = process.argv.slice(2);
const messageAt = args.indexOf('--message');
const filesAt = args.indexOf('--files');
const messagePath = messageAt >= 0 ? args[messageAt + 1] : undefined;
if (!messagePath || messagePath.startsWith('--')) {
  console.error('usage: check-commit.ts --message <file> --files <path>...');
  process.exit(2);
}
const paths: string[] = [];
if (filesAt >= 0) {
  for (const arg of args.slice(filesAt + 1)) {
    if (arg === '--message') break;
    paths.push(arg);
  }
}

const problems = checkMessage(readFileSync(messagePath, 'utf8'));
const files: StagedFile[] = [];
for (const path of paths) {
  try {
    const buffer = readFileSync(path);
    files.push({
      path,
      size: buffer.length,
      content: buffer.includes(0) ? null : buffer.toString('utf8'),
    });
  } catch {
    problems.push(`${path}: cannot read the file`);
  }
}
problems.push(...checkFiles(files));
process.exitCode = report(problems);
