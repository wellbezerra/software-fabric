import { expect, it } from 'vitest';
import { expectedPaths } from '../../../src/workflow/paths.ts';

function spec(entries: string) {
  return `## Contracts and interfaces\n- \`schemas/result.v1.json\`\n\n## Expected files\n${entries}\n\n## Non-goals\n- \`outside.ts\`\n`;
}

it('preserves a brace glob and deduplicates entries while omitting explicit acceptance targets', () => {
  expect(
    expectedPaths(
      spec(
        '- `src/{api,ui}/**`, `scripts/factory.ts`, `tests/acceptance/SPEC-009/**`\n- `scripts/factory.ts`',
      ),
    ),
  ).toEqual(['src/{api,ui}/**', 'scripts/factory.ts']);
});

it.each([
  'src/../outside.ts',
  '/src/file.ts',
  'src/**/.env.production',
  'tests/{acceptance,integration}/**',
  'docs/l*/**',
  '**/*.ts',
])('refuses unsafe or overbroad targets such as %s', (entry) => {
  expect(() => expectedPaths(spec(`- \`${entry}\``))).toThrow();
});

it('refuses unclosed backticks instead of authorizing a partial assignment', () => {
  expect(() => expectedPaths(spec('- `src/api.ts`, `src/ui.ts'))).toThrow();
});
