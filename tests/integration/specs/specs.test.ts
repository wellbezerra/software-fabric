import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'sf specs-'));
const good = readFileSync(`${root}docs/specs/SPEC-006-spec-v1-check.md`, 'utf8');

function check(args: string[], cwd = root) {
  const r = spawnSync('node', [join(root, 'scripts/factory.ts'), 'check', ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout };
}
function save(name: string, text: string) {
  const file = join(tmp, name);
  writeFileSync(file, text);
  return file;
}

describe('factory check', () => {
  it('passes the repository specs silently', () => {
    expect(check([])).toEqual({ code: 0, out: '' });
  });
  it('is clean with no specs directory and exits 2 for an unreadable file', () => {
    expect(check([], tmp)).toEqual({ code: 0, out: '' });
    expect(check([join(tmp, 'missing.md')]).code).toBe(2);
  });
  it('checks front matter by schema', () => {
    const files = [
      save('SPEC-006-a.md', good.replace('risk: medium', 'risk: extreme')),
      save('SPEC-006-b.md', good.replace('issue: 8\n', '')),
      save('SPEC-006-c.md', good.replace('budget:', 'owner: me\nbudget:')),
    ];
    const r = check(files);
    expect(r.code).toBe(1);
    for (const [i, key] of ['risk', 'issue', 'owner'].entries()) {
      expect(r.out).toMatch(new RegExp(`${files[i]}.* ${key}`));
    }
  });
  it('refuses front matter outside the subset', () => {
    const nested = save('SPEC-006-d.md', good.replace('budget: default', 'budget:\n  usd: 5'));
    const open = save('SPEC-006-e.md', good.replace('budget: default\n---', 'budget: default'));
    expect(check([nested])).toMatchObject({ code: 1 });
    expect(check([open])).toMatchObject({ code: 1 });
  });
  it('checks id, title, sections, criteria, size and placeholders', () => {
    const cases: [string, string, string][] = [
      ['SPEC-007-x.md', good, 'id SPEC-006'],
      ['SPEC-006-f.md', good.replace('# SPEC-006: spec.v1', '# SPEC-006: no'), 'title'],
      ['SPEC-006-g.md', good.replace('## Non-goals', '## Nope'), 'Non-goals'],
      ['SPEC-006-h.md', good.replace('### AC2', '### AC3'), 'AC3'],
      ['SPEC-006-i.md', good.replace('layer: integration', 'layer: manual'), 'layer'],
      ['SPEC-006-j.md', `${good}${'x'.repeat(8200)}`, 'size'],
    ];
    for (const [name, text, needle] of cases) {
      const r = check([save(name, text)]);
      expect(r.code).toBe(1);
      expect(r.out).toContain(needle);
    }
    const t = check([`${root}docs/specs/TEMPLATE.md`]);
    expect(t.code).toBe(1);
    expect(t.out).toContain('placeholder');
  });
  it('is part of gate:fast after check:docs', () => {
    const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')).scripts;
    expect(pkg['check:specs']).toBe('node scripts/factory.ts check');
    expect(pkg['gate:fast']).toContain('npm run check:docs && npm run check:specs');
    const dir = mkdtempSync(join(tmpdir(), 'sf gate-'));
    for (const f of ['package.json', 'scripts', 'src', 'schemas']) {
      cpSync(join(root, f), join(dir, f), { recursive: true });
    }
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    mkdirSync(join(dir, 'docs/specs'), { recursive: true });
    const run = () => spawnSync('npm', ['run', 'check:specs'], { cwd: dir, encoding: 'utf8' });
    expect(run().status).toBe(0);
    writeFileSync(join(dir, 'docs/specs/SPEC-009-bad.md'), 'nope\n');
    expect(run().status).not.toBe(0);
  });
});
