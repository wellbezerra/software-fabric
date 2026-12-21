import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  approvedFixture,
  cleanup,
  drive,
  type Fixture,
  fakeLaunchers,
  git,
  recordingTransport,
  repo,
  SPEC,
  worktreeOf,
} from '../SPEC-018/support.ts';
import {
  commitFiles,
  nextPacket,
  type Packet,
  readyBody,
  submit,
  writeResult,
} from '../SPEC-029/support.ts';
import { CHECKPOINT, expectCurrentCheckpoint, ledgerText } from './support.ts';

/** Runs the repository's pre-commit hook in the fixture checkout. */
function preCommit(fx: Fixture): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(repo, 'scripts/hooks/pre-commit.ts')], {
      cwd: fx.dir,
      env: fx.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, output }));
  });
}

async function forgedCheckpoint(root: string): Promise<string> {
  const generated = JSON.parse(await readFile(join(root, CHECKPOINT), 'utf8')) as Record<
    string,
    unknown
  >;
  return `${JSON.stringify({ ...generated, state: 'merged' })}\n`;
}

describe('SPEC-019 AC5: workflow compatibility', () => {
  afterEach(cleanup);

  it('AC5: drive and its gates progress to merged with generated checkpoints in the spec checkout', async () => {
    const fx = await approvedFixture();
    await expectCurrentCheckpoint(fx.dir);
    const { launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.steps.at(-1)?.state_after).toBe('merged');
    const projection = await expectCurrentCheckpoint(worktreeOf(fx));
    expect(projection.state).toBe('merged');
    const gates = (await ledgerText(worktreeOf(fx)))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { gate?: string; exit_code?: number })
      .filter((event) => event.gate !== undefined);
    expect(gates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ gate: 'gate:fast', exit_code: 0 }),
        expect.objectContaining({ gate: 'gate:full', exit_code: 0 }),
      ]),
    );
  }, 10_000);

  it('AC5: submit accepts the generated checkpoint but refuses an unrelated dirty file', async () => {
    const fx = await approvedFixture();
    const issued = await nextPacket(fx);
    expect(issued.code, issued.stderr).toBe(0);
    await writeResult(fx.dir, issued.packet as Packet, readyBody);

    const placeholder = join(fx.dir, 'src/placeholder.txt');
    const original = await readFile(placeholder, 'utf8');
    await writeFile(placeholder, `${original}unrelated change\n`);
    const ledger = await ledgerText(fx.dir);
    const checkpoint = await readFile(join(fx.dir, CHECKPOINT));
    const dirty = await submit(fx);
    expect(dirty.code).not.toBe(0);
    expect(dirty.stderr.length).toBeGreaterThan(0);
    expect(await ledgerText(fx.dir)).toBe(ledger);
    expect((await readFile(join(fx.dir, CHECKPOINT))).equals(checkpoint)).toBe(true);

    await writeFile(placeholder, original);
    const clean = await submit(fx);
    expect(clean.code, clean.stderr).toBe(0);
    expect((await expectCurrentCheckpoint(fx.dir)).state).toBe('validating');
    const last = (await ledgerText(fx.dir)).trim().split('\n').at(-1) ?? '{}';
    expect(JSON.parse(last)).toMatchObject({ to: 'validating', gate: 'gate:fast', exit_code: 0 });
  }, 10_000);

  it('AC5: submit refuses a delivery whose commit changes the checkpoint', async () => {
    const fx = await approvedFixture();
    const issued = await nextPacket(fx);
    expect(issued.code, issued.stderr).toBe(0);
    await commitFiles(
      fx.dir,
      { [CHECKPOINT]: await forgedCheckpoint(fx.dir) },
      'feat: agent rewrites the checkpoint',
    );
    await writeResult(fx.dir, issued.packet as Packet, readyBody);
    const ledger = await ledgerText(fx.dir);
    const out = await submit(fx);
    expect(out.code).not.toBe(0);
    expect(out.stderr.length).toBeGreaterThan(0);
    expect(await ledgerText(fx.dir)).toBe(ledger);
  }, 10_000);

  it('AC5: the pre-commit hook accepts the generated checkpoint and refuses an agent change', async () => {
    const fx = await approvedFixture();
    await git(fx.dir, 'checkout', '-q', '-b', 'spec/018-factory-drive');
    await expectCurrentCheckpoint(fx.dir);
    await git(fx.dir, 'add', CHECKPOINT);
    const generated = await preCommit(fx);
    expect(generated.code, generated.output).toBe(0);

    await writeFile(join(fx.dir, CHECKPOINT), await forgedCheckpoint(fx.dir));
    await git(fx.dir, 'add', CHECKPOINT);
    const forged = await preCommit(fx);
    expect(forged.code).not.toBe(0);
    expect(forged.output.trim().length).toBeGreaterThan(0);
  }, 10_000);
});
