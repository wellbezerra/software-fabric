import { describe, expect, it } from 'vitest';
import {
  agentsText,
  problemLines,
  ruleRow,
  runCheck,
  validFiles,
  withDocsFixture,
} from './support.ts';

describe('AC4: rule IDs are unique and ordered', () => {
  it('exits 1, naming R-02 as out of order and R-03 as duplicate', () => {
    const agents = agentsText({
      rows: [
        ruleRow('R-01', 'Rule one is enforced.', 'check: `package.json`'),
        ruleRow('R-03', 'Rule three is enforced.', 'planned: SPEC-004'),
        ruleRow('R-02', 'Rule two is enforced.', 'judgment: reviewer'),
        ruleRow('R-03', 'Rule three again.', 'judgment: owner'),
      ],
    });
    const run = withDocsFixture({ ...validFiles(), 'AGENTS.md': agents }, runCheck);
    const problems = problemLines(run.output);
    expect(run.status).toBe(1);
    expect(problems.some((l) => l.includes('R-02') && /order/i.test(l))).toBe(true);
    expect(problems.some((l) => l.includes('R-03') && /duplicate|dup/i.test(l))).toBe(true);
  });
});
