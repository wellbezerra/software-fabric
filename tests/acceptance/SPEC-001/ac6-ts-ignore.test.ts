import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

const TS_IGNORE_ABOVE_VALID_LINE = `// @ts-ignore
export const value: number = 1;
`;

describe('AC6: a ts-ignore comment fails gate:fast', () => {
  it('exits non-zero and names noTsIgnore for src/ignore.ts', () => {
    const run = runGate({ 'src/ignore.ts': TS_IGNORE_ABOVE_VALID_LINE }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('noTsIgnore');
  });
});
