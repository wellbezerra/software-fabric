import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { loadSchemas, validateDocument } from '../../../src/contracts/index.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const schemas = loadSchemas(`${root}schemas/`);
const example = JSON.parse(readFileSync(`${root}schemas/examples/result-implementer.json`, 'utf8'));

it('refuses an implementer file under tests/acceptance/', () => {
  const doc = { ...example, files: ['tests/acceptance/SPEC-007/a.test.ts'] };
  expect(validateDocument(schemas, doc)[0]?.pointer).toBe('/files/0');
});
it('accepts other test paths', () => {
  const doc = { ...example, files: ['tests/unit/a.test.ts', 'tests/integration/b.test.ts'] };
  expect(validateDocument(schemas, doc)).toEqual([]);
});
