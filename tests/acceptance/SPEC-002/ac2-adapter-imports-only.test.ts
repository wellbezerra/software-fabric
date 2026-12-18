import { describe, expect, it } from 'vitest';
import { claudeText, runCheck, validFiles, withDocsFixture } from './support.ts';

describe('AC2: an adapter with only imports, headings and comments passes', () => {
  it('exits 0 and prints nothing', () => {
    const run = withDocsFixture({ ...validFiles(), 'CLAUDE.md': claudeText() }, runCheck);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toBe('');
  });
});
