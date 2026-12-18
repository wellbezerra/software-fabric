import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { adapter, adr, agents, goodRows, runCheckDocs, sectionNames } from './helpers.ts';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');

function lines(stdout: string): string[] {
  return stdout.split('\n').filter((line) => line !== '');
}

describe('check:docs', () => {
  it('passes on a valid fixture, silently', () => {
    const result = runCheckDocs({});
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('refuses an adapter that adds a rule', () => {
    const result = runCheckDocs({ 'CLAUDE.md': `${adapter}Always run the tests twice.\n` });
    expect(result.code).toBe(1);
    expect(lines(result.stdout)).toHaveLength(1);
    expect(result.stdout).toMatch(/^CLAUDE\.md:6: .*no rules/);
  });

  it('accepts an adapter with headings, comments and imports', () => {
    const text = '# T\n\n<!-- a\nmulti-line -->\n\n@AGENTS.md\n';
    expect(runCheckDocs({ 'CLAUDE.md': text })).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('refuses rules with empty or invalid enforcement, by line', () => {
    const rows = ['| R-01 | A | |', '| R-02 | B | maybe: later |'];
    const result = runCheckDocs({ 'AGENTS.md': agents(rows) });
    expect(result.code).toBe(1);
    const out = lines(result.stdout);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^AGENTS\.md:\d+: R-01/);
    expect(out[1]).toMatch(/^AGENTS\.md:\d+: R-02/);
    const first = Number(/:(\d+):/.exec(out[0] ?? '')?.[1]);
    const second = Number(/:(\d+):/.exec(out[1] ?? '')?.[1]);
    expect(second).toBe(first + 1);
  });

  it('refuses unordered and duplicate rule IDs', () => {
    const rows = ['R-01', 'R-03', 'R-02', 'R-03'].map((id) => `| ${id} | X | planned: SPEC-003 |`);
    const result = runCheckDocs({ 'AGENTS.md': agents(rows) });
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/R-02.*out of order/);
    expect(result.stdout).toMatch(/R-03.*duplicate/);
  });

  it('refuses a check path that does not exist, then accepts an existing one', () => {
    const missing = agents(['| R-01 | X | check: `scripts/does-not-exist.ts` |']);
    const first = runCheckDocs({ 'AGENTS.md': missing });
    expect(first.code).toBe(1);
    expect(first.stdout).toContain('scripts/does-not-exist.ts');
    const existing = agents(['| R-01 | X | check: `scripts/check-docs.ts` |']);
    expect(runCheckDocs({ 'AGENTS.md': existing }).code).toBe(0);
  });

  it('refuses missing and misordered sections', () => {
    const names = sectionNames.filter((name) => name !== 'Tracking');
    const roles = names.indexOf('Roles');
    const safety = names.indexOf('Safety');
    [names[roles], names[safety]] = [names[safety] as string, names[roles] as string];
    const result = runCheckDocs({ 'AGENTS.md': agents(goodRows, names) });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Tracking');
    expect(result.stdout).toContain('Safety');
  });

  it('reports only the faulty ADR', () => {
    const result = runCheckDocs({
      'docs/adr/0002-second.md': adr({ status: 'done', sections: ['Context', 'Decision'] }),
      'docs/adr/0003-third.md': adr(),
    });
    expect(result.code).toBe(1);
    const out = lines(result.stdout);
    expect(out).toHaveLength(2);
    for (const line of out) expect(line).toMatch(/^docs\/adr\/0002-second\.md:/);
    expect(result.stdout).toContain('Consequences');
    expect(result.stdout).toContain('status');
  });

  it('reports a gap in ADR numbers', () => {
    const result = runCheckDocs({ 'docs/adr/0003-third.md': adr() });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('0002');
    expect(result.stdout).toContain('missing');
  });

  it('treats a missing AGENTS.md as a problem', () => {
    const result = runCheckDocs({}, ['AGENTS.md']);
    expect(result.code).toBe(1);
    expect(result.stdout).toMatch(/^AGENTS\.md:1: /);
  });

  it('exits 2 on a usage error', () => {
    const result = spawnSync('node', ['scripts/check-docs.ts', '--bad'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
  });

  it('passes on this repository through npm', () => {
    const result = spawnSync('npm', ['run', '--silent', 'check:docs'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect({ code: result.status, out: result.stdout }).toEqual({ code: 0, out: '' });
  });
});
