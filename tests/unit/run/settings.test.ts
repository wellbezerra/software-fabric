import { expect, it } from 'vitest';
import { buildArgs, buildPrompt, buildSettings } from '../../../src/run/settings.ts';
import type { Packet } from '../../../src/run/types.ts';

function packet(role: Packet['role'], writes: string[]): Packet {
  return {
    schema: 'packet.v1',
    spec: 'SPEC-014',
    issue: 18,
    role,
    rail: 'claude',
    model: 'model-under-test',
    base_sha: 'a'.repeat(40),
    reads: ['docs/specs/SPEC-014-x.md', 'src/a.ts'],
    writes,
    result_path: '.factory/results/SPEC-014/tip.json',
  };
}
const resultFile = '/repo/.factory/results/SPEC-014/tip.json';

it.each([
  ['implementer', ['src/run/**', 'README.md']],
  ['validator', ['tests/acceptance/SPEC-014/**']],
  ['pr-reviewer', []],
] as const)('limits edits to the packet writes for %s', (role, writes) => {
  const settings = buildSettings(packet(role, [...writes]), resultFile, null);
  const edits = settings.permissions.allow.filter((rule) => /^(Edit|Write)\(/.test(rule));
  expect(edits.sort()).toEqual(
    [...writes.map((w) => `./${w}`), `//repo/.factory/results/SPEC-014/tip.json`]
      .flatMap((g) => [`Edit(${g})`, `Write(${g})`])
      .sort(),
  );
  expect(settings.permissions.allow).not.toContain('Edit');
  expect(settings.permissions.deny).toEqual(
    expect.arrayContaining([
      'Read(./.env*)',
      'Bash(git push:*)',
      'Bash(gh:*)',
      'WebFetch',
      'WebSearch',
    ]),
  );
  expect(settings.otelHeadersHelper).toBeUndefined();
  expect(settings.sandbox).toEqual({
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: true,
    network: { allowedDomains: [] },
  });
  expect(settings.permissions.deny).toEqual(
    expect.arrayContaining(['Bash(git add -f:*)', 'Bash(git add --force:*)', 'Bash(curl:*)']),
  );
});

it('names the headers helper only when given', () => {
  expect(
    buildSettings(packet('implementer', []), resultFile, 'node helper').otelHeadersHelper,
  ).toBe('node helper');
});

it('builds the prompt from packet data and the arguments from the packet model', () => {
  const p = packet('implementer', ['src/run/**']);
  const prompt = buildPrompt(p, resultFile, 'SKILL BODY');
  expect(prompt.startsWith('SKILL BODY')).toBe(true);
  expect(prompt.indexOf('SKILL BODY')).toBeLessThan(prompt.indexOf('Role: implementer'));
  expect(prompt).toContain('Role: implementer');
  expect(prompt).toContain('Spec: docs/specs/SPEC-014-x.md');
  expect(prompt).toContain('- src/a.ts');
  expect(prompt).toContain('- src/run/**');
  expect(prompt).toContain(p.result_path);
  const args = buildArgs(p, prompt, '/s.json');
  expect(args).toEqual([
    '-p',
    prompt,
    '--model',
    'model-under-test',
    '--output-format',
    'json',
    '--permission-mode',
    'dontAsk',
    '--settings',
    '/s.json',
  ]);
});

it.each([
  ['implementer', 'claude', 'test-implementer'],
  ['validator', 'openai', 'test-validator'],
  ['pr-reviewer', 'claude', 'test-"reviewer"'],
] as const)('uses the exact JSON model value for %s on the %s rail', (role, rail, model) => {
  const p = { ...packet(role, []), rail, model };
  expect(buildPrompt(p, resultFile, 'BODY')).toContain(`"model": ${JSON.stringify(p.model)}`);
});

it('adds a Recovery section only for a recovery packet', () => {
  const base = packet('validator', ['tests/acceptance/SPEC-014/**']);
  const plain = buildPrompt(base, resultFile, 'BODY');
  expect(plain).not.toContain('Recovery');
  const test = buildPrompt({ ...base, recover: 'test' }, resultFile, 'BODY');
  expect(test.startsWith(plain)).toBe(true);
  expect(test).toContain('rejected as a test bug');
  expect(test).toContain('HEAD unchanged is refused');
  const impl = buildPrompt(
    { ...packet('implementer', ['src/**']), recover: 'implementation' },
    resultFile,
    'BODY',
  );
  expect(impl).toContain('last event of the spec');
  expect(impl).toContain('docs/ledger/SPEC-014.jsonl');
  expect(impl).not.toContain('SPEC-NNN');
  expect(impl).toContain('do not change the acceptance suite');
  expect(impl).not.toContain('test bug');
});

it('adds the pull request line only when a number is given', () => {
  const base = packet('pr-reviewer', []);
  const plain = buildPrompt(base, resultFile, 'BODY');
  expect(plain).not.toContain('Pull request:');
  const withPr = buildPrompt(base, resultFile, 'BODY', 42);
  expect(withPr).toContain('Pull request: #42');
  expect(withPr.startsWith(plain)).toBe(true);
});
