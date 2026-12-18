import { describe, expect, it } from 'vitest';
import {
  agentsText,
  lineNumber,
  problemLines,
  ruleRow,
  runCheck,
  validFiles,
  withDocsFixture,
} from './support.ts';

describe('AC3: a rule without valid enforcement is refused', () => {
  it('exits 1 and names the empty row and the invalid row by file and line', () => {
    const agents = agentsText({
      rows: [
        ruleRow('R-01', 'Rule one is enforced.', 'check: `package.json`'),
        ruleRow('R-02', 'Rule two has no enforcement.', ''),
        ruleRow('R-03', 'Rule three has an invalid form.', 'maybe: later'),
      ],
    });
    const emptyLine = lineNumber(agents, '| R-02 |');
    const invalidLine = lineNumber(agents, '| R-03 |');
    const run = withDocsFixture({ ...validFiles(), 'AGENTS.md': agents }, runCheck);
    const problems = problemLines(run.output);
    expect(run.status).toBe(1);
    expect(problems.some((l) => l.startsWith(`AGENTS.md:${emptyLine}:`))).toBe(true);
    expect(problems.some((l) => l.startsWith(`AGENTS.md:${invalidLine}:`))).toBe(true);
  });
});
