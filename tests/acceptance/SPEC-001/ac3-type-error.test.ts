import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

const UNCHECKED_INDEX = `export function first(items: number[]): number {
  return items[0];
}
`;

describe('AC3: a strict type error fails gate:fast', () => {
  it('exits non-zero and shows a TypeScript error for src/typed.ts', () => {
    const run = runGate({ 'src/typed.ts': UNCHECKED_INDEX }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('src/typed.ts');
    expect(run.output).toContain('error TS');
  });
});
