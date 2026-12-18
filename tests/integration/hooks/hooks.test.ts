import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const ghToken = `gh${'p_'}${'a1B2'.repeat(9)}`;
const suppression = 'biome' + '-ignore';
const noCheck = '@ts-' + 'nocheck';

interface Result {
  code: number | null;
  output: string;
}

function run(cmd: string, args: string[], cwd: string): Result {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  return { code: r.status, output: `${r.stdout}${r.stderr}` };
}

let dir: string;
let counter = 0;

const git = (...args: string[]) => run('git', args, dir);

/** Stages the files, tries a commit, then restores the fixture to its initial state. */
function attempt(
  files: Record<string, string>,
  message: string[] = ['feat: x'],
  branch = 'spec/999-x',
): Result {
  git('checkout', '-q', '-B', branch);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  git('add', '-f', '--', ...Object.keys(files));
  const result = git('commit', ...message.flatMap((m) => ['-m', m]));
  git('reset', '-q', '--hard', 'base');
  git('clean', '-qfd', '-e', 'node_modules');
  return result;
}

const valid = () => ({ [`ok${counter++}.txt`]: 'fine\n' });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'hooks-fixture-'));
  for (const entry of ['.githooks', 'scripts', 'src', 'package.json']) {
    cpSync(join(repoRoot, entry), join(dir, entry), { recursive: true });
  }
  symlinkSync(join(repoRoot, 'node_modules'), join(dir, 'node_modules'), 'dir');
  git('init', '-q', '-b', 'spec/999-x');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
  run('npm', ['run', 'prepare'], dir);
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'chore: base');
  git('tag', 'base');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('install', () => {
  it('AC1 sets core.hooksPath in a repository', () => {
    expect(git('config', 'core.hooksPath').output.trim()).toBe('.githooks');
  });

  it('AC1 does nothing outside a git repository', () => {
    const plain = mkdtempSync(join(tmpdir(), 'hooks-plain-'));
    try {
      cpSync(join(repoRoot, 'scripts'), join(plain, 'scripts'), { recursive: true });
      cpSync(join(repoRoot, 'package.json'), join(plain, 'package.json'));
      const result = run('npm', ['run', 'prepare'], plain);
      expect(result.code).toBe(0);
      expect(existsSync(join(plain, '.git'))).toBe(false);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe('pre-commit', () => {
  it.each(['main', 'develop'])('AC2 refuses commits on %s', (branch) => {
    const result = attempt(valid(), ['feat: x'], branch);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain(branch);
  });

  it('AC2 accepts a commit on a spec branch', () => {
    expect(attempt(valid()).code).toBe(0);
  });

  it('AC3 refuses 20481 bytes, accepts 20480 and a big lockfile', () => {
    const big = attempt({ 'big.txt': 'x'.repeat(20481) });
    expect(big.code).not.toBe(0);
    expect(big.output).toContain('big.txt');
    expect(big.output).toContain('20481');
    expect(attempt({ 'edge.txt': 'x'.repeat(20480) }).code).toBe(0);
    expect(attempt({ 'package-lock.json': ' '.repeat(30000) }).code).toBe(0);
  });

  it('AC4 refuses secret files but not .env.example', () => {
    expect(attempt({ '.env': 'A=1\n' }).code).not.toBe(0);
    expect(attempt({ 'config/.env.local': 'A=1\n' }).code).not.toBe(0);
    expect(attempt({ '.env.example': 'A=\n' }).code).toBe(0);
  });

  it('AC4 refuses secret text without echoing it', () => {
    const result = attempt({ 'src/a.ts': `export const t = '${ghToken}';\n` });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('GitHub token');
    expect(result.output).not.toContain(ghToken);
  });

  it('AC5 refuses suppressions in code and accepts them in prose', () => {
    const b = attempt({ 'src/b.ts': `// ${suppression} lint/x: y\nexport {};\n` });
    expect(b.code).not.toBe(0);
    expect(b.output).toContain('src/b.ts:1');
    const c = attempt({ 'src/c.ts': `// ${noCheck}\nexport {};\n` });
    expect(c.code).not.toBe(0);
    expect(c.output).toContain('src/c.ts:1');
    expect(attempt({ 'notes.md': `${suppression} ${noCheck}\n` }).code).toBe(0);
  });
});

describe('commit-msg', () => {
  it('AC6 enforces Conventional Commits', () => {
    const bad = attempt(valid(), ['update stuff']);
    expect(bad.code).not.toBe(0);
    expect(bad.output).toContain('commit message header');
    expect(attempt(valid(), ['feat(SPEC-003): add hooks']).code).toBe(0);
    expect(attempt(valid(), ["Merge branch 'develop' into spec/999-x"]).code).toBe(0);
    const long = attempt(valid(), [`fix: ${'a'.repeat(96)}`]);
    expect(long.code).not.toBe(0);
    expect(long.output).toContain('commit message header');
  });

  it('AC7 refuses AI attribution and accepts human co-authors', () => {
    const claude = attempt(valid(), [
      'feat: x',
      'Co-Authored-By: Claude Opus <noreply@anthropic.com>',
    ]);
    expect(claude.code).not.toBe(0);
    expect(attempt(valid(), ['feat: x', '🤖 Generated with Claude Code']).code).not.toBe(0);
    expect(attempt(valid(), ['feat: x', 'Co-authored-by: Jane Doe <jane@example.com>']).code).toBe(
      0,
    );
  });
});

describe('check-commit', () => {
  it('AC8 prints the same problem lines as the hooks', () => {
    const header = 'update stuff';
    const content = 'x'.repeat(20481);
    writeFileSync(join(dir, 'msg.txt'), `${header}\n`);
    writeFileSync(join(dir, 'big.txt'), content);
    const direct = run(
      'node',
      ['scripts/hooks/check-commit.ts', '--message', 'msg.txt', '--files', 'big.txt'],
      dir,
    );
    // git stops at pre-commit before commit-msg, so each hook is run on its own problem.
    const fileLines = attempt({ 'big.txt': content }).output.split('\n');
    const messageLines = attempt(valid(), [header]).output.split('\n');
    git('reset', '-q', '--hard', 'base');
    expect(direct.code).toBe(1);
    expect(direct.output).toContain('commit message header');
    expect(direct.output).toContain('big.txt: 20481 bytes');
    const lines = direct.output.trim().split('\n');
    const hookLines = [...fileLines, ...messageLines];
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(hookLines).toContain(line);
  });
});
