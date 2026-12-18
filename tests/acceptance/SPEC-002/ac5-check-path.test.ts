import { describe, expect, it } from 'vitest';
import { agentsText, ruleRow, runCheck, validFiles, withDocsFixture } from './support.ts';

describe('AC5: a check that does not exist is refused', () => {
  it('exits 1 naming the missing path, and exits 0 once the path exists', () => {
    const missing = agentsText({
      rows: [ruleRow('R-01', 'Rule one is enforced.', 'check: `scripts/does-not-exist.ts`')],
    });
    const missingRun = withDocsFixture({ ...validFiles(), 'AGENTS.md': missing }, runCheck);
    expect(missingRun.status).toBe(1);
    expect(missingRun.output).toContain('scripts/does-not-exist.ts');

    const existing = agentsText({
      rows: [ruleRow('R-01', 'Rule one is enforced.', 'check: `package.json`')],
    });
    const existingRun = withDocsFixture({ ...validFiles(), 'AGENTS.md': existing }, runCheck);
    expect(existingRun.status).toBe(0);
  });
});
