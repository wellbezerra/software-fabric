import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

describe('AC1: a lint error fails gate:fast', () => {
  it('exits non-zero and names src/bad.ts', () => {
    const run = runGate(
      { 'src/bad.ts': 'export const used = 1;\nconst unused = 2;\n' },
      'gate:fast',
    );
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('src/bad.ts');
  });
});
