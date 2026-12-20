// AC5: a generated checkpoint that matches the verified ledger permits progress at checkout, hook,
// submit and gate boundaries; agent writes, forged values and unrelated dirty files are refused.
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkpointRel,
  Fixture,
  ledgerRel,
  line,
  projectLedger,
  repoRoot,
  SPEC,
} from './support.ts';

/** A spec checkout in `implementing`, with the implementer's commit made and its result written. */
let ready: Fixture;

function readyToSubmit(fx: Fixture): void {
  fx.createDraft();
  fx.approve();
  fx.startBranch();
  const packet = fx.packet();
  fx.write('src/feature.ts', 'export const value = 1;\n');
  fx.gitOk('add', 'src/feature.ts');
  fx.gitOk('commit', '-q', '--no-verify', '-m', 'feat(fixture): add feature');
  fx.writeResult(packet, {
    status: 'READY',
    files: ['src/feature.ts'],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  });
}

function installHook(fx: Fixture): void {
  const hook = join(repoRoot, 'scripts/hooks/pre-commit.ts');
  fx.write('.hooks/pre-commit', `#!/bin/sh\nexec node "${hook}" "$@"\n`);
  chmodSync(fx.path('.hooks/pre-commit'), 0o755);
  fx.gitOk('config', 'core.hooksPath', '.hooks');
  fx.write('.git/info/exclude', '.hooks/\n');
}

beforeAll(() => {
  ready = new Fixture('ac5');
  readyToSubmit(ready);
}, 30_000);

afterAll(() => ready?.cleanup());

function expectRefused(fx: Fixture, ledger: string): void {
  const r = fx.factory(['submit', SPEC]);
  expect(r.status, r.stderr).not.toBe(0);
  expect(r.stderr.trim().length).toBeGreaterThan(0);
  expect(fx.read(ledgerRel)).toBe(ledger);
  const status = JSON.parse(fx.must(['status', SPEC]).stdout) as Record<string, unknown>;
  expect(status.state).toBe('implementing');
}

describe('AC5: workflow compatibility', () => {
  it('the checkout carries a generated checkpoint that matches the verified ledger', () => {
    expect(ready.read(checkpointRel)).toBe(line(projectLedger(ready.read(ledgerRel))));
    expect(ready.git('status', '--porcelain').stdout).toContain('docs/checkpoints/');
  });

  it('submit and its gate accept the generated checkpoint and refresh it', () => {
    const fx = ready.clone('ac5-ok');
    try {
      const r = fx.factory(['submit', SPEC]);
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout)).toMatchObject({ state: 'validating' });
      expect(fx.read(checkpointRel)).toBe(line(projectLedger(fx.read(ledgerRel))));
      // The next checkout step still progresses with the new generated checkpoint present.
      const next = fx.factory(['next', SPEC]);
      expect(next.status, next.stderr).toBe(0);
      expect(JSON.parse(next.stdout)).toMatchObject({ role: 'validator' });
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses a checkpoint whose values differ from the verified ledger', () => {
    const fx = ready.clone('ac5-forged');
    try {
      const ledger = fx.read(ledgerRel);
      const cp = JSON.parse(fx.read(checkpointRel)) as Record<string, unknown>;
      fx.write(checkpointRel, `${JSON.stringify({ ...cp, state: 'reviewing' })}\n`);
      expectRefused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses an agent commit that changes the checkpoint', () => {
    const fx = ready.clone('ac5-agent');
    try {
      const ledger = fx.read(ledgerRel);
      const cp = JSON.parse(fx.read(checkpointRel)) as Record<string, unknown>;
      fx.write(checkpointRel, `${JSON.stringify({ ...cp, round: 7 })}\n`);
      fx.gitOk('add', checkpointRel);
      fx.gitOk('commit', '-q', '--no-verify', '-m', 'chore(fixture): agent edits checkpoint');
      expectRefused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses an unrelated dirty file next to the generated checkpoint', () => {
    const fx = ready.clone('ac5-dirty');
    try {
      const ledger = fx.read(ledgerRel);
      fx.write('stray.txt', 'unrelated change\n');
      expectRefused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('submit refuses an unrelated modified tracked file', () => {
    const fx = ready.clone('ac5-dirty-tracked');
    try {
      const ledger = fx.read(ledgerRel);
      fx.write('src/feature.ts', 'export const value = 2;\n');
      expectRefused(fx, ledger);
    } finally {
      fx.cleanup();
    }
  });

  it('the pre-commit hook accepts the generated checkpoint and refuses a forged one', () => {
    const fx = ready.clone('ac5-hook');
    try {
      installHook(fx);
      fx.write('src/other.ts', 'export const other = 1;\n');
      fx.gitOk('add', 'src/other.ts', checkpointRel);
      const ok = fx.git('commit', '-q', '-m', 'feat(fixture): add other');
      expect(ok.status, ok.stderr).toBe(0);

      const cp = JSON.parse(fx.read(checkpointRel)) as Record<string, unknown>;
      fx.write(checkpointRel, `${JSON.stringify({ ...cp, state: 'merged' })}\n`);
      fx.gitOk('add', checkpointRel);
      const head = fx.head();
      const bad = fx.git('commit', '-q', '-m', 'chore(fixture): forge checkpoint');
      expect(bad.status).not.toBe(0);
      expect(`${bad.stdout}${bad.stderr}`).toContain(checkpointRel);
      expect(fx.head()).toBe(head);
    } finally {
      fx.cleanup();
    }
  });
});
