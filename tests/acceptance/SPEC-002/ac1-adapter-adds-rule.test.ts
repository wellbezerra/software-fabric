import { describe, expect, it } from 'vitest';
import {
  claudeText,
  lineNumber,
  problemLines,
  runCheck,
  validFiles,
  withDocsFixture,
} from './support.ts';

describe('AC1: an adapter that adds a rule is refused', () => {
  it('exits 1 and reports CLAUDE.md at the line of the added rule', () => {
    const rule = 'Always run the tests twice.';
    const claude = claudeText([rule]);
    const line = lineNumber(claude, rule);
    const run = withDocsFixture({ ...validFiles(), 'CLAUDE.md': claude }, runCheck);
    expect(run.status).toBe(1);
    expect(problemLines(run.output).some((l) => l.startsWith(`CLAUDE.md:${line}:`))).toBe(true);
  });
});
