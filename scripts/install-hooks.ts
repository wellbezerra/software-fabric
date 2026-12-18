// npm `prepare` script: points git at .githooks/. Does nothing outside a git repository.
import { spawnSync } from 'node:child_process';

const inRepo = spawnSync('git', ['rev-parse', '--git-dir'], { stdio: 'ignore' }).status === 0;
if (inRepo) {
  const set = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' });
  if (set.status !== 0) {
    console.error('git config core.hooksPath failed');
    process.exitCode = 1;
  }
}
