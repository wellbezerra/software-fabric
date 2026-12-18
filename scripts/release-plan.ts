// Prints the next release as one JSON line: node scripts/release-plan.ts
import { execFileSync } from 'node:child_process';
import { latestTag, planRelease } from '../src/release/index.ts';

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const tags = git('tag', '--list', 'v*', '--merged', 'HEAD').split('\n').filter(Boolean);
const previous = latestTag(tags);
const range = previous ? [`${previous}..HEAD`] : ['HEAD'];
const commits = git('log', '--format=%s%x1f%b%x1e', ...range)
  .split('\x1e')
  .map((entry) => entry.replace(/^\n/, ''))
  .filter((entry) => entry.trim() !== '')
  .map((entry) => {
    const [subject = '', body = ''] = entry.split('\x1f');
    return { subject, body };
  });
console.log(JSON.stringify(planRelease(previous, commits)));
