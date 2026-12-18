import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  adrDir,
  checkAdapter,
  checkAdr,
  checkAdrNumbers,
  checkAgents,
  formatProblem,
  type Problem,
} from '../src/docs/index.ts';

const root = process.cwd();
const adapters = ['CLAUDE.md', 'GEMINI.md'];

function readIfPresent(path: string): string | null {
  try {
    return readFileSync(join(root, path), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function run(): Problem[] {
  const problems: Problem[] = [];
  const agents = readIfPresent('AGENTS.md');
  if (agents === null) {
    problems.push({ file: 'AGENTS.md', line: 1, message: 'file is missing' });
  } else {
    problems.push(...checkAgents('AGENTS.md', agents, (path) => existsSync(join(root, path))));
  }
  for (const file of adapters) {
    const text = readIfPresent(file);
    if (text !== null) problems.push(...checkAdapter(file, text));
  }
  let names: string[] = [];
  try {
    names = readdirSync(join(root, adrDir)).filter((name) => name.endsWith('.md'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  for (const name of names.sort()) {
    const file = `${adrDir}/${name}`;
    problems.push(...checkAdr(file, readFileSync(join(root, file), 'utf8')));
  }
  problems.push(...checkAdrNumbers(names));
  return problems;
}

if (process.argv.length > 2) {
  process.stderr.write(
    'usage: node scripts/check-docs.ts (no arguments; run from the repository root)\n',
  );
  process.exit(2);
}
try {
  const problems = run();
  for (const problem of problems) process.stdout.write(`${formatProblem(problem)}\n`);
  process.exit(problems.length > 0 ? 1 : 0);
} catch (error) {
  process.stderr.write(`check-docs: ${(error as Error).message}\n`);
  process.exit(2);
}
