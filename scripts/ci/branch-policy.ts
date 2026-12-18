// node scripts/ci/branch-policy.ts --base <branch> --head <branch>
import { checkBranchPolicy } from '../../src/ci/index.ts';

const args = process.argv.slice(2);
const value = (flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const base = value('--base');
const head = value('--head');
if (!base || !head) {
  console.error('usage: branch-policy.ts --base <branch> --head <branch>');
  process.exit(2);
}
const problems = checkBranchPolicy(base, head);
for (const p of problems) console.error(p);
process.exitCode = problems.length > 0 ? 1 : 0;
