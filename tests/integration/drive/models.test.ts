import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { verifyHistory } from '../../../src/ledger/index.ts';
import {
  type Fixture,
  fakeLauncher,
  fakeTransport,
  git,
  makeFixture,
  runDrive,
  spec,
} from './fixture.ts';

let fx: Fixture;
beforeEach(() => {
  fx = makeFixture();
  fx.approve();
});
afterEach(() => fx.cleanup());

const factoryModels = () => join(fx.cwd, 'models.yaml');
const swap = (file: string, from: string, to: string) =>
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(from, to));
const packets = () => {
  const dir = join(fx.tree, '.factory/packets', spec);
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { model: string });
};

it('takes the implementer model from the factory checkout, not the spec worktree', async () => {
  swap(factoryModels(), 'claude-sonnet-5-5\n      effort', 'factory-only-model\n      effort');
  const { launcher } = fakeLauncher();
  const result = await runDrive(fx.cwd, [], {
    launcher,
    transport: fakeTransport(() => git(fx.tree, 'rev-parse', 'HEAD')),
  });
  expect(result.lines[0]?.step).toBe('implementer');
  expect(packets().map((packet) => packet.model)).toContain('factory-only-model');
  expect(readFileSync(join(fx.tree, 'models.yaml'), 'utf8')).not.toContain('factory-only-model');
});

it('refuses without a session when the factory models.yaml is missing', async () => {
  rmSync(factoryModels());
  const { launcher, calls } = fakeLauncher();
  const before = fx.ledger();
  const result = await runDrive(fx.cwd, [], { launcher });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(factoryModels());
  expect(calls).toHaveLength(0);
  expect(fx.ledger()).toBe(before);
  expect(verifyHistory(fx.cwd, spec).events.at(-1)?.to).toBe('approved');
});
