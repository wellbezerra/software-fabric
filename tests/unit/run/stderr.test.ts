import { expect, it } from 'vitest';
import { lastLine, stderrTail } from '../../../src/run/stderr.ts';

it('omits an empty stderr', () => {
  expect(stderrTail('', {})).toBeUndefined();
  expect(stderrTail('  \n', {})).toBeUndefined();
});

it('keeps the last 4000 characters', () => {
  const tail = stderrTail(`${'a'.repeat(5000)}END`, {});
  expect(tail).toHaveLength(4000);
  expect(tail?.endsWith('END')).toBe(true);
});

it('redacts token shapes', () => {
  const text = [
    `ghp_${'a1'.repeat(12)}`,
    `github_pat_${'B2'.repeat(12)}`,
    `sk-${'c3'.repeat(12)}`,
    'Authorization: Bearer abc.def',
    'xoxb-12345-abc',
    'plain words',
  ].join('\n');
  const tail = stderrTail(text, {}) ?? '';
  expect(tail).not.toMatch(/ghp_|github_pat_|sk-|abc\.def|xoxb/);
  expect(tail).toContain('plain words');
  expect(tail).toContain('[redacted]');
});

it('redacts secret environment values of length 8 or more only', () => {
  const env = {
    MY_TOKEN: 'launcher-supplied-value-123',
    API_KEY: 'short',
    PATH: '/usr/bin/xyz123',
  };
  const tail = stderrTail('bad launcher-supplied-value-123 short /usr/bin/xyz123', env);
  expect(tail).toBe('bad [redacted] short /usr/bin/xyz123');
});

it('takes the last non-empty line, cut to 200 characters', () => {
  expect(lastLine('one\ntwo\n\n  \n')).toBe('two');
  expect(lastLine('x'.repeat(300))).toHaveLength(200);
});

it('redacts a secret that straddles the 4000 character cut', () => {
  const value = 'launcher-supplied-value-123';
  const text = `${'a'.repeat(100)} ${value} Bearer abcdef.ghijkl ${'b'.repeat(3990)}`;
  const tail = stderrTail(text, { auth_token: value }) ?? '';
  expect(tail.length).toBeLessThanOrEqual(4000);
  expect(tail).not.toContain('supplied-value');
  expect(tail).not.toContain('ghijkl');
  const cut = `${value}${'c'.repeat(3990)}`;
  expect(stderrTail(cut, { MY_PASS: value })).not.toContain('value-123');
});
