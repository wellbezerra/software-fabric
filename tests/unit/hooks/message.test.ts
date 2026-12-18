import { describe, expect, it } from 'vitest';
import { checkMessage } from '../../../src/hooks/index.ts';

describe('commit message header', () => {
  it.each([
    'feat: add hooks',
    'feat(SPEC-003): add hooks',
    'fix(a.b_c)!: break',
    'revert: undo',
    "Merge branch 'develop' into x",
    'Revert "feat: x"',
    'fixup! feat: x',
    'squash! feat: x',
  ])('accepts %s', (message) => {
    expect(checkMessage(`${message}\n`)).toEqual([]);
  });

  it.each([
    'update stuff',
    'feat:',
    'feat: ',
    'feat:x',
    'wip: x',
    'feat(): x',
    'feat(a b): x',
    'Feat: x',
    '',
  ])('refuses %j', (message) => {
    expect(checkMessage(message)).toHaveLength(1);
  });

  it('limits the header to 100 characters', () => {
    expect(checkMessage(`fix: ${'a'.repeat(95)}\n`)).toEqual([]);
    expect(checkMessage(`fix: ${'a'.repeat(96)}\n`)[0]).toContain('101 characters');
  });

  it('ignores comment lines', () => {
    expect(checkMessage('# note\nfeat: x\n# Co-authored-by: Claude\n')).toEqual([]);
  });
});

describe('AI attribution', () => {
  it.each([
    'Co-Authored-By: Claude Opus <noreply@anthropic.com>',
    'co-authored-by: Copilot <x@y.z>',
    '🤖 Generated with Claude Code',
    'Generated with [Cursor](https://cursor.com)',
  ])('refuses %s', (line) => {
    expect(checkMessage(`feat: x\n\n${line}\n`)).toHaveLength(1);
  });

  it('accepts human co-authors', () => {
    expect(checkMessage('feat: x\n\nCo-authored-by: Jane Doe <jane@example.com>\n')).toEqual([]);
  });
});
