import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

it('factory validate refuses an implementer result with an acceptance path', () => {
  const doc = JSON.parse(readFileSync(`${root}schemas/examples/result-implementer.json`, 'utf8'));
  doc.files = ['tests/acceptance/SPEC-007/a.test.ts'];
  const file = join(mkdtempSync(join(tmpdir(), 'sf-impl-')), 'r.json');
  writeFileSync(file, JSON.stringify(doc));
  const r = spawnSync('node', [join(root, 'scripts/factory.ts'), 'validate', file], {
    encoding: 'utf8',
  });
  expect(r.status).toBe(1);
  expect(r.stdout).toContain('/files');
});
