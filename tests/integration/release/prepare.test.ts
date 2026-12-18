import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { LedgerError } from '../../../src/ledger/index.ts';
import { prepareRelease } from '../../../src/release/command.ts';
import { cleanup, cli, fixture } from './fixture.ts';

afterEach(cleanup);

test('AC1: prepare twice yields one PR, one changelog and a stable manifest', async () => {
  const f = fixture();
  const first = await prepareRelease(f.root, 'v0.2.0', f.deps);
  const text = readFileSync(first.manifest, 'utf8');
  const second = await prepareRelease(f.root, 'v0.2.0', f.deps);
  expect(first.created).toBe(true);
  expect(second.created).toBe(false);
  expect(f.state.pulls).toHaveLength(1);
  expect(f.state.calls.filter((c) => c === 'createPull')).toHaveLength(1);
  expect(readFileSync(second.manifest, 'utf8')).toBe(text);
  const manifest = JSON.parse(text);
  expect(manifest.commits.map((c: { subject: string }) => c.subject)).toEqual([
    'feat(SPEC-001): first',
    'fix(SPEC-002): second',
  ]);
  expect(manifest.specs.map((s: { issue: number }) => s.issue)).toEqual([11, 12]);
  expect(manifest.issues).toEqual([11, 12, 20]);
  expect(f.state.pulls[0]?.body).toContain('feat(SPEC-001): first');
  expect(f.state.pulls[0]?.body).not.toContain(manifest.digest);
});

test('AC1: refuses specs that are not merged in the ledger and old versions', async () => {
  const f = fixture();
  await expect(prepareRelease(f.root, 'v0.1.0', f.deps)).rejects.toThrow('newer than');
  await expect(
    prepareRelease(f.root, 'v0.2.0', {
      ...f.deps,
      specState: (_r, id) => ({ issue: 1, merged: id !== 'SPEC-002' }),
    }),
  ).rejects.toThrow('SPEC-002 is not merged');
  expect(f.state.calls).toEqual([]);
});

test('AC2: reconciles assignee, labels, milestone and Project fields once', async () => {
  const f = fixture();
  await prepareRelease(f.root, 'v0.2.0', f.deps);
  expect(f.state.pulls[0]).toMatchObject({
    assignees: ['boss'],
    labels: ['release', 'P1'],
    milestone: 3,
  });
  expect(f.state.remote.items[0]?.values).toEqual({
    Workspace: { singleSelectOptionId: 'software-factory' },
    Kind: { singleSelectOptionId: 'infra' },
    Status: { singleSelectOptionId: 'In review' },
    Sprint: { singleSelectOptionId: 'Sprint 1' },
  });
  f.state.calls.length = 0;
  await prepareRelease(f.root, 'v0.2.0', f.deps);
  expect(f.state.calls).toEqual([]);
});

test('AC3: reports each missing Development link individually', async () => {
  const f = fixture();
  f.state.linked = [11];
  const error = await prepareRelease(f.root, 'v0.2.0', f.deps).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(LedgerError);
  const lines = (error as Error).message.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('#12');
  expect(lines[1]).toContain('#20');
  expect(f.state.pulls[0]?.body).not.toMatch(/#12|#20/);
});

test('refuses a disarmed factory and bad usage with the documented exit codes', () => {
  const f = fixture();
  expect(cli(f.root, 'release').code).toBe(2);
  expect(cli(f.root, 'release', 'prepare', '1.0').code).toBe(2);
  expect(cli(f.root, 'release', 'cut', 'v1.0.0').err).toContain('usage: factory release');
  const file = join(f.root, 'factory.yaml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('armed: true', 'armed: false'));
  const refused = cli(f.root, 'release', 'prepare', 'v0.2.0');
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('disarmed');
  expect(refused.out + refused.err).not.toContain('secret-token-value');
});
