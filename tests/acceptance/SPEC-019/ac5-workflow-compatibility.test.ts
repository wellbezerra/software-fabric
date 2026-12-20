import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approve,
  CHECKPOINT,
  DRAFT,
  type Fixture,
  factory,
  git,
  LEDGER,
  makeFixture,
  newSpec,
} from './support.ts';

function preCommit(fx: Fixture) {
  const out = spawnSync(process.execPath, ['scripts/hooks/pre-commit.ts'], {
    cwd: fx.root,
    encoding: 'utf8',
    env: { ...process.env, FACTORY_OWNER_PUBLIC_KEY: fx.publicKeyPath },
  });
  return { status: out.status, output: `${out.stdout}${out.stderr}` };
}

describe('AC5: workflow compatibility', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = makeFixture(true);
    expect(newSpec(fx).status).toBe(0);
    expect(approve(fx).status).toBe(0);
  });

  afterEach(() => {
    fx.cleanup();
  });

  it('lets the generated checkpoint for the active spec pass the pre-commit hook', () => {
    git(fx.root, ['add', DRAFT, LEDGER, CHECKPOINT]);
    const hook = preCommit(fx);
    expect(hook.status, hook.output).toBe(0);
  });

  it('refuses an agent change to the checkpoint in the pre-commit hook', () => {
    const generated = readFileSync(join(fx.root, CHECKPOINT), 'utf8');
    const forged = JSON.parse(generated) as Record<string, unknown>;
    forged.state = 'merged';
    writeFileSync(join(fx.root, CHECKPOINT), `${JSON.stringify(forged)}\n`);
    git(fx.root, ['add', CHECKPOINT]);

    const hook = preCommit(fx);
    expect(hook.status).not.toBe(0);
    expect(hook.output.trim().length).toBeGreaterThan(0);
  });

  it('leaves the verified factory state readable after a forged checkpoint is refused', () => {
    writeFileSync(join(fx.root, CHECKPOINT), '{"schema":"checkpoint.v1","state":"merged"}\n');
    const status = factory(fx, ['status', 'SPEC-019']);
    expect(status.status, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout).state).toBe('approved');
  });
});
