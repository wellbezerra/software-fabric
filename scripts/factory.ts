// node scripts/factory.ts validate <file>...
// node scripts/factory.ts check [<file>...]

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadSchemas, validateText } from '../src/contracts/index.ts';
import { checkSpec } from '../src/specs/index.ts';

const [command, ...args] = process.argv.slice(2);
if (command !== 'validate' && command !== 'check') {
  console.error('usage: factory.ts validate <file>... | check [<file>...]');
  process.exit(2);
}
let files = args;
if (command === 'validate' && files.length === 0) {
  console.error('usage: factory.ts validate <file>...');
  process.exit(2);
}
if (command === 'check' && files.length === 0) {
  const dir = 'docs/specs';
  try {
    files = readdirSync(dir)
      .filter((f) => /^SPEC-.*\.md$/.test(f))
      .sort()
      .map((f) => `${dir}/${f}`);
  } catch {
    files = [];
  }
}
const schemas = loadSchemas(fileURLToPath(new URL('../schemas/', import.meta.url)));
const specSchema = schemas.get('spec.v1');
let problems = 0;
for (const file of files) {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`${file}: cannot read file (${(e as NodeJS.ErrnoException).code})`);
    process.exit(2);
  }
  const found =
    command === 'check' && specSchema
      ? checkSpec(file, text, specSchema)
      : validateText(schemas, file, text);
  for (const line of found) {
    console.log(line);
    problems++;
  }
}
process.exitCode = problems > 0 ? 1 : 0;
