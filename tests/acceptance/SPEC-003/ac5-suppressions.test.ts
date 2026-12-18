import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attemptCommit,
  BIOME_IGNORE,
  createFixture,
  removeFixture,
  TS_NOCHECK,
} from './support.ts';

describe('AC5: lint suppressions are refused in code, not in prose', () => {
  let dir = '';

  beforeAll(() => {
    dir = createFixture();
  });

  afterAll(() => {
    if (dir !== '') {
      removeFixture(dir);
    }
  });

  it('refuses src/b.ts with a Biome suppression line, naming file:line', () => {
    const body = `// ${BIOME_IGNORE}: test\nexport const b = 1;\n`;
    const result = attemptCommit(dir, 'src/b.ts', 'feat: add b', body);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('src/b.ts:1');
  });

  it('refuses src/c.ts with a type-check suppression line, naming file:line', () => {
    const body = `// ${TS_NOCHECK}\nexport const c = 1;\n`;
    const result = attemptCommit(dir, 'src/c.ts', 'feat: add c', body);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('src/c.ts:1');
  });

  it('accepts notes.md mentioning both markers in prose', () => {
    const body = `Never add ${BIOME_IGNORE} or ${TS_NOCHECK} to code.\n`;
    const result = attemptCommit(dir, 'notes.md', 'docs: add notes', body);
    expect(result.status).toBe(0);
  });
});
