import { describe, expect, it } from 'vitest';
import { runCheck } from './support.ts';

describe('AC1: the repository specs pass', () => {
  it('exits 0 and prints nothing for docs/specs/SPEC-001 to SPEC-006', () => {
    const result = runCheck([]);
    expect(result.output).not.toMatch(/Cannot find module|ERR_MODULE_NOT_FOUND/);
    expect(result.status).toBe(0);
    expect(result.output.trim()).toBe('');
  });
});
