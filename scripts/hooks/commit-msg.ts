import { readFileSync } from 'node:fs';
import { checkMessage } from '../../src/hooks/index.ts';
import { report } from './report.ts';

const file = process.argv[2];
if (!file) {
  console.error('commit-msg: the message file is missing');
  process.exitCode = 1;
} else {
  process.exitCode = report(checkMessage(readFileSync(file, 'utf8')));
}
