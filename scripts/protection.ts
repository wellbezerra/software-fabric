// Compares the versioned rulesets with GitHub, or applies them:
//   node scripts/protection.ts check [--live <file>]
//   node scripts/protection.ts apply
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { diffRulesets, type Ruleset } from '../src/protection/index.ts';

const [command, ...rest] = process.argv.slice(2);
if (command !== 'check' && command !== 'apply') {
  console.error('usage: protection.ts check [--live <file>] | apply');
  process.exit(2);
}
const liveAt = rest.indexOf('--live');
const liveFile = liveAt >= 0 ? rest[liveAt + 1] : undefined;
if (liveAt >= 0 && !liveFile) {
  console.error('usage: protection.ts check [--live <file>]');
  process.exit(2);
}

const dir = new URL('../.github/rulesets/', import.meta.url);
const wanted: Ruleset[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Ruleset);

function gh(args: string[], input?: string): string {
  return execFileSync('gh', ['api', ...args], { encoding: 'utf8', input });
}

function fetchLive(): Array<Ruleset & { id: number }> {
  const list = JSON.parse(gh(['repos/{owner}/{repo}/rulesets'])) as Array<{ id: number }>;
  return list.map((r) => JSON.parse(gh([`repos/{owner}/{repo}/rulesets/${r.id}`])));
}

try {
  if (command === 'check') {
    const live = liveFile ? (JSON.parse(readFileSync(liveFile, 'utf8')) as Ruleset[]) : fetchLive();
    const problems = diffRulesets(wanted, live);
    for (const p of problems) console.error(p);
    process.exitCode = problems.length > 0 ? 1 : 0;
  } else {
    const live = fetchLive();
    for (const ruleset of wanted) {
      const existing = live.find((l) => l.name === ruleset.name);
      const body = JSON.stringify(ruleset);
      if (existing) {
        gh(['-X', 'PUT', `repos/{owner}/{repo}/rulesets/${existing.id}`, '--input', '-'], body);
        console.log(`updated ${ruleset.name}`);
      } else {
        gh(['-X', 'POST', 'repos/{owner}/{repo}/rulesets', '--input', '-'], body);
        console.log(`created ${ruleset.name}`);
      }
    }
  }
} catch (error) {
  console.error(
    `protection ${command} failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 2;
}
