// node scripts/factory.ts validate <file>...

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadSchemas, validateText } from '../src/contracts/index.ts';

const [command, ...files] = process.argv.slice(2);
if (command !== 'validate' || files.length === 0) {
  console.error('usage: factory.ts validate <file>...');
  process.exit(2);
}
const schemas = loadSchemas(fileURLToPath(new URL('../schemas/', import.meta.url)));
let problems = 0;
for (const file of files) {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`${file}: cannot read file (${(e as NodeJS.ErrnoException).code})`);
    process.exit(2);
  }
  for (const line of validateText(schemas, file, text)) {
    console.log(line);
    problems++;
  }
}
process.exitCode = problems > 0 ? 1 : 0;
