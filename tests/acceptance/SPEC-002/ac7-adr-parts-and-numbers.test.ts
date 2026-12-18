import { describe, expect, it } from 'vitest';
import { adrText, problemLines, runCheck, validFiles, withDocsFixture } from './support.ts';

const BAD_ADR = 'docs/adr/0002-second.md';

describe('AC7: ADRs need their parts and continuous numbers', () => {
  it('reports only 0002 for a missing section and an invalid status', () => {
    const files = {
      ...validFiles(),
      [BAD_ADR]: adrText({
        title: 'Second decision',
        status: 'done',
        sections: ['Context', 'Decision'],
      }),
      'docs/adr/0003-third.md': adrText({ title: 'Third decision' }),
    };
    const run = withDocsFixture(files, runCheck);
    const problems = problemLines(run.output);
    expect(run.status).toBe(1);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((l) => l.includes('0002'))).toBe(true);
    expect(run.output).toContain('Consequences');
    expect(run.output).toContain('done');
  });

  it('reports the gap at 0002 when only 0001 and 0003 exist', () => {
    const files = {
      ...validFiles(),
      'docs/adr/0003-third.md': adrText({ title: 'Third decision' }),
    };
    const run = withDocsFixture(files, runCheck);
    expect(run.status).toBe(1);
    expect(run.output).toContain('0002');
    expect(/missing|gap/i.test(run.output)).toBe(true);
  });
});
