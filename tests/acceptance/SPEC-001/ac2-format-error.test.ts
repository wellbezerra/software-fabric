import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

const DOUBLE_QUOTES_4_SPACES = `export function greet(name: string): string {
    return "hello " + name;
}
`;

describe('AC2: a format deviation fails gate:fast', () => {
  it('exits non-zero and names src/format.ts', () => {
    const run = runGate({ 'src/format.ts': DOUBLE_QUOTES_4_SPACES }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('src/format.ts');
  });
});
