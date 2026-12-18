import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, run } from '../ci/helpers.ts';

const load = (n: string) =>
  JSON.parse(readFileSync(join(ROOT, `.github/rulesets/${n}.json`), 'utf8'));

function liveFile(live: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), 'sf-prot-')), 'live.json');
  writeFileSync(path, JSON.stringify(live));
  return path;
}

describe('protection check --live', () => {
  it('exits 0 on a matching live file', () => {
    const live = [load('develop'), load('main')].map((r, i) => ({ ...r, id: i + 1 }));
    const r = run(ROOT, 'scripts/protection.ts', 'check', '--live', liveFile(live));
    expect([r.code, r.err]).toEqual([0, '']);
  });

  it('names develop and the missing check, nothing about main', () => {
    const develop = load('develop');
    const rule = develop.rules.find((x: { type: string }) => x.type === 'required_status_checks');
    rule.parameters.required_status_checks = rule.parameters.required_status_checks.filter(
      (c: { context: string }) => c.context !== 'commits',
    );
    const r = run(
      ROOT,
      'scripts/protection.ts',
      'check',
      '--live',
      liveFile([develop, load('main')]),
    );
    expect(r.code).toBe(1);
    const lines = r.err.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('protect-develop');
    expect(lines[0]).toContain('commits');
  });

  it('exits 2 on bad usage', () => {
    expect(run(ROOT, 'scripts/protection.ts', 'nope').code).toBe(2);
  });
});
