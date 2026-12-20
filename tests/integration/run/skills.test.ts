import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runCommand } from '../../../src/run/index.ts';
import { buildPrompt } from '../../../src/run/settings.ts';
import type { TraceRequest } from '../../../src/run/types.ts';
import { loadSkill, SKILL_ROLES } from '../../../src/skills/index.ts';
import { endpoint, type Fixture, fake, makeFixture, root, schemas, spec } from './codex-fixture.ts';

let fx: Fixture;
const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH, ...extra });
const args = (tool: string) => ['implementer', spec, '--tool', tool];
const skillFile = (dir: string) => join(dir, 'skills/implementer/SKILL.md');

beforeEach(() => {
  fx = makeFixture();
});
afterEach(() => fx.cleanup());

for (const tool of ['claude', 'codex'] as const) {
  it(`AC4 puts only the role skill before the packet data for ${tool}`, async () => {
    const packet = fx.assign(tool === 'codex' ? 'openai' : 'claude');
    const { calls, launcher } = fake(fx, packet, { tool });
    const out = await runCommand(fx.cwd, schemas, args(tool), { launcher, env: env() });
    expect(out.exitCode).toBe(0);
    const call = calls[0];
    const prompt = (tool === 'codex' ? call?.args.at(-1) : call?.args[1]) as string;
    const mine = loadSkill(join(fx.cwd, 'skills'), 'implementer').body;
    expect(prompt.startsWith(mine.trimEnd())).toBe(true);
    expect(prompt.indexOf(mine.trimEnd())).toBeLessThan(prompt.indexOf('Role: implementer'));
    expect(prompt).toContain(`"model": ${JSON.stringify(packet.model)}`);
    expect(prompt).not.toContain('name: implementer');
    for (const role of SKILL_ROLES.filter((r) => r !== 'implementer'))
      expect(prompt).not.toContain(loadSkill(join(root, 'skills'), role).body.trimEnd());
  });
}

it('AC4 composes the prompt for every role from its own skill only', () => {
  const packet = {
    role: 'x',
    model: 'test-model',
    reads: ['docs/specs/a.md'],
    writes: [],
    result_path: 'r.json',
  };
  for (const role of SKILL_ROLES) {
    const prompt = buildPrompt(
      { ...packet, role } as never,
      '/r.json',
      loadSkill(join(root, 'skills'), role).body,
    );
    expect(prompt).toContain(
      `# ${loadSkill(join(root, 'skills'), role).body.split('\n')[0]?.slice(2)}`,
    );
    for (const other of SKILL_ROLES.filter((r) => r !== role))
      expect(prompt).not.toContain(loadSkill(join(root, 'skills'), other).body.trimEnd());
  }
});

it('AC5 records the skill and sends factory.skill_version for claude', async () => {
  const packet = fx.assign('claude');
  const { calls, launcher } = fake(fx, packet, { tool: 'claude' });
  const out = await runCommand(fx.cwd, schemas, args('claude'), {
    launcher,
    env: env({ LANGWATCH_OTEL_ENDPOINT: endpoint, LANGWATCH_INGEST_KEY_FILE: fx.keyFile }),
  });
  const bytes = readFileSync(skillFile(fx.cwd));
  expect(out.data.skill).toEqual({
    name: 'implementer',
    version: '1.2.0',
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  expect(calls[0]?.env.OTEL_RESOURCE_ATTRIBUTES).toContain('factory.skill_version=1.2.0');
});

it('AC5 exports factory.skill_version in the codex span', async () => {
  const packet = fx.assign('openai');
  const { launcher } = fake(fx, packet);
  const requests: TraceRequest[] = [];
  await runCommand(fx.cwd, schemas, args('codex'), {
    launcher,
    env: env({ LANGWATCH_OTEL_ENDPOINT: endpoint, LANGWATCH_INGEST_KEY_FILE: fx.keyFile }),
    exporter: async (r) => void requests.push(r),
  });
  const span = JSON.parse(requests[0]?.body ?? '{}').resourceSpans[0].scopeSpans[0].spans[0];
  expect(span.attributes).toContainEqual({
    key: 'factory.skill_version',
    value: { stringValue: '1.2.0' },
  });
});

for (const tool of ['claude', 'codex'] as const) {
  it(`AC6 refuses a missing or invalid skill before any ${tool} session`, async () => {
    const packet = fx.assign(tool === 'codex' ? 'openai' : 'claude');
    const { calls, launcher } = fake(fx, packet, { tool });
    const before = fx.ledger();
    const refused = () => runCommand(fx.cwd, schemas, args(tool), { launcher, env: env() });
    writeFileSync(skillFile(fx.cwd), 'no front matter');
    await expect(refused()).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(/skill implementer/),
    });
    rmSync(skillFile(fx.cwd));
    await expect(refused()).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(/skill implementer.*does not exist/),
    });
    expect(calls).toHaveLength(0);
    expect(fx.ledger()).toBe(before);
  });
}
