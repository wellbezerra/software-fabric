import { describe, expect, it } from 'vitest';
import { agentsText, runCheck, validFiles, withDocsFixture } from './support.ts';

describe('AC6: missing or misordered sections of AGENTS.md are refused', () => {
  it('exits 1 naming the missing section Tracking and the misplaced section Safety', () => {
    const agents = agentsText({
      sections: [
        'Project',
        'Rules',
        'Definition of Done',
        'Safety',
        'Roles',
        'Delegation and subagents',
        'Memory and resume',
        'Commits and pull requests',
      ],
    });
    const run = withDocsFixture({ ...validFiles(), 'AGENTS.md': agents }, runCheck);
    expect(run.status).toBe(1);
    expect(run.output).toContain('Tracking');
    expect(run.output).toContain('Safety');
  });
});
