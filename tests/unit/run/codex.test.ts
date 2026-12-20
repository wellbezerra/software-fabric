import { expect, it } from 'vitest';
import { costUsd } from '../../../src/budget/prices.ts';
import { buildCodexArgs, parseCodexStream } from '../../../src/run/codex.ts';
import { buildTraceRequest } from '../../../src/run/export.ts';
import { buildSettings } from '../../../src/run/settings.ts';
import type { Packet } from '../../../src/run/types.ts';

function packet(role: Packet['role'], writes: string[]): Packet {
  return {
    schema: 'packet.v1',
    spec: 'SPEC-016',
    issue: 20,
    role,
    rail: 'openai',
    model: 'model-under-test',
    base_sha: 'a'.repeat(40),
    reads: ['docs/specs/SPEC-016-x.md'],
    writes,
    result_path: '.factory/results/SPEC-016/tip.json',
  };
}

it.each([
  ['implementer', ['src/run/**']],
  ['validator', ['tests/acceptance/SPEC-016/**']],
  ['pr-reviewer', []],
] as const)('builds sandboxed codex arguments for %s', (role, writes) => {
  const args = buildCodexArgs(packet(role, [...writes]), 'the prompt', '/repo/wt', '/repo/.r');
  expect(args).toEqual([
    'exec',
    '-m',
    'model-under-test',
    '-s',
    'workspace-write',
    '-C',
    '/repo/wt',
    '--json',
    '--ephemeral',
    '--add-dir',
    '/repo/.r',
    'the prompt',
  ]);
  expect(args.filter((a) => a === '--add-dir')).toHaveLength(1);
  const text = args.join(' ');
  expect(text).not.toMatch(/dangerously|danger-full-access|cloud|remote|bypass|OPENAI|Bearer/i);
});

it('parses the thread id and the last turn.completed usage', () => {
  const lines = [
    '{"type":"thread.started","thread_id":"t-1"}',
    '{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"output_tokens":2}}',
    'oops',
    '[1]',
    '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":4,"output_tokens":5}}',
  ].join('\n');
  expect(parseCodexStream(lines)).toEqual({
    threadId: 't-1',
    completed: true,
    inputTokens: 10,
    cachedInputTokens: 4,
    lastMessage: null,
    outputTokens: 5,
  });
  expect(parseCodexStream('{"type":"thread.started","thread_id":"t"}')).toMatchObject({
    threadId: 't',
    completed: false,
    inputTokens: null,
  });
  expect(parseCodexStream('').threadId).toBeNull();
});

it('computes cost with and without a cached price', () => {
  const price = { input_usd_per_mtok: 2, output_usd_per_mtok: 10 };
  expect(costUsd(price, 1000, 400, 200)).toBe(0.004);
  expect(costUsd({ ...price, cached_input_usd_per_mtok: 0.5 }, 1000, 400, 200)).toBe(0.0034);
  expect(costUsd(price, 1000, null, 0)).toBe(0.002);
  expect(costUsd(undefined, 1, 0, 1)).toBeNull();
  expect(costUsd(price, null, null, null)).toBeNull();
});

it('builds an OTLP request with one span and the bearer header', () => {
  const request = buildTraceRequest(
    'https://c.example.test/otel//',
    { Authorization: 'Bearer launcher-supplied-value-123' },
    {
      spec: 'SPEC-016',
      role: 'implementer',
      tool: 'codex',
      model: 'm',
      skillVersion: '1.2.3',
      inputTokens: 3,
      cachedInputTokens: null,
      outputTokens: 4,
      costUsd: 0.5,
      exitStatus: 0,
      outcome: 'failed',
      startedAt: '2026-12-18T10:00:00.000Z',
      endedAt: '2026-12-18T10:00:01.000Z',
    },
  );
  expect(request.url).toBe('https://c.example.test/otel/v1/traces');
  expect(request.headers).toMatchObject({ Authorization: 'Bearer launcher-supplied-value-123' });
  const span = JSON.parse(request.body).resourceSpans[0].scopeSpans[0].spans[0];
  expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
  expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
  expect(span.status.code).toBe(2);
  expect(span.endTimeUnixNano).toBe('1797588001000000000');
  const names = span.attributes.map((a: { key: string }) => a.key);
  expect(names).not.toContain('factory.cached_input_tokens');
  expect(names).toContain('factory.cost_usd');
  expect(span.attributes).toContainEqual({
    key: 'factory.skill_version',
    value: { stringValue: '1.2.3' },
  });
});

it('denies git add with force in the common flag positions', () => {
  const deny = buildSettings(packet('implementer', ['a']), '/r.json', null).permissions.deny;
  expect(deny).toEqual(
    expect.arrayContaining([
      'Bash(git add -f:*)',
      'Bash(git add -A -f:*)',
      'Bash(git add . -f:*)',
      'Bash(git add --all --force:*)',
      'Bash(git add -Af:*)',
    ]),
  );
});

it('adds each distinct git dir after the result dir', () => {
  const args = buildCodexArgs(packet('implementer', []), 'p', '/wt', '/repo/.r', [
    '/repo/.git/worktrees/S',
    '/repo/.git',
    '/repo/.git',
  ]);
  const dirs = args.flatMap((a, i) => (args[i - 1] === '--add-dir' ? [a] : []));
  expect(dirs).toEqual(['/repo/.r', '/repo/.git/worktrees/S', '/repo/.git']);
});

it('keeps the last agent_message and ignores other items', () => {
  const item = (type: string, text: unknown) =>
    JSON.stringify({ type: 'item.completed', item: { type, text } });
  const out = parseCodexStream(
    [item('agent_message', 'first'), item('reasoning', 'x'), item('agent_message', 'last')].join(
      '\n',
    ),
  );
  expect(out.lastMessage).toBe('last');
  expect(parseCodexStream('{"type":"turn.started"}').lastMessage).toBeNull();
});
