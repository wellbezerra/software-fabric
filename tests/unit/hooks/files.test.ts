import { describe, expect, it } from 'vitest';
import { checkBranch, checkFiles, findSecrets, type StagedFile } from '../../../src/hooks/index.ts';

const file = (path: string, content: string | null = 'ok\n', size = 10): StagedFile => ({
  path,
  size,
  content,
});
const ghToken = `gh${'p_'}${'a1B2'.repeat(9)}`;
const suppression = 'biome' + '-ignore';
const noCheck = '@ts-' + 'nocheck';

describe('checkBranch', () => {
  it('refuses main and develop, naming the branch', () => {
    expect(checkBranch('main')[0]).toContain('main');
    expect(checkBranch('develop')[0]).toContain('develop');
  });
  it('allows other branches and a detached HEAD', () => {
    expect(checkBranch('spec/003-x')).toEqual([]);
    expect(checkBranch(null)).toEqual([]);
  });
});

describe('checkFiles size', () => {
  it('refuses above 20480 bytes, naming file and size', () => {
    expect(checkFiles([file('a.txt', 'x', 20481)])[0]).toContain('a.txt: 20481 bytes');
    expect(checkFiles([file('a.txt', 'x', 20480)])).toEqual([]);
  });
  it('exempts package-lock.json at any depth', () => {
    expect(checkFiles([file('package-lock.json', '{}', 30000)])).toEqual([]);
    expect(checkFiles([file('web/package-lock.json', '{}', 30000)])).toEqual([]);
    expect(checkFiles([file('other.lock', '{}', 30000)])).not.toEqual([]);
  });
});

describe('checkFiles secret files', () => {
  it('refuses .env files at any depth but not .env.example', () => {
    expect(checkFiles([file('.env')])).toHaveLength(1);
    expect(checkFiles([file('config/.env.local')])).toHaveLength(1);
    expect(checkFiles([file('.env.example')])).toEqual([]);
  });
});

describe('checkFiles secret text', () => {
  it('names the kind and never prints the match', () => {
    const problems = checkFiles([file('src/a.ts', `const t = '${ghToken}';\n`)]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('GitHub token');
    expect(problems[0]).not.toContain(ghToken);
  });
  it('detects each pattern kind', () => {
    const cases: Record<string, string> = {
      'private key': `-----BEGIN ${'PRIVATE'} KEY-----`,
      'GitHub token': `github${'_pat_'}${'A'.repeat(22)}`,
      'Anthropic key': `sk${'-ant-'}${'a'.repeat(20)}`,
      'AWS access key': `AK${'IA'}${'A'.repeat(16)}`,
      'hard-coded credential': `pass${'word'} = "hunter2hunter2"`,
    };
    for (const [name, text] of Object.entries(cases)) expect(findSecrets(text)).toContain(name);
  });
  it('skips binary files', () => {
    expect(checkFiles([file('a.png', null)])).toEqual([]);
  });
});

describe('checkFiles suppressions', () => {
  it('refuses them in code with file:line', () => {
    const text = `const a = 1;\n// ${suppression} lint/x: y\n`;
    expect(checkFiles([file('src/b.ts', text)])[0]).toContain('src/b.ts:2');
    expect(checkFiles([file('src/c.mjs', `// ${noCheck}\n`)])[0]).toContain('src/c.mjs:1');
  });
  it('allows them in prose', () => {
    expect(checkFiles([file('notes.md', `${suppression} ${noCheck}\n`)])).toEqual([]);
  });
});
