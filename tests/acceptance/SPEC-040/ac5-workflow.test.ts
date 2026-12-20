import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { approvedFixture, BRANCH } from '../SPEC-018/support.ts';
import {
  CHECKPOINT,
  cleanup,
  commitFiles,
  drive,
  events,
  expectCurrentCheckpoint,
  type Fixture,
  fakeLaunchers,
  git,
  ledgerBytes,
  nextPacket,
  openFixture,
  type Packet,
  project,
  raw,
  readCheckpoint,
  readyBody,
  recordingTransport,
  repo,
  SPEC,
  submit,
  worktreeOf,
  writeResult,
} from './support.ts';

const preCommit = join(repo, 'scripts/hooks/pre-commit.ts');

/** Approved fixture in `implementing` with a READY result; returns the approved-state checkpoint. */
async function implementing() {
  const fx = await openFixture();
  const approvedCheckpoint = (await readCheckpoint(fx.dir)) as Buffer;
  expect(JSON.parse(approvedCheckpoint.toString('utf8'))).toMatchObject({ state: 'approved' });
  const issued = await nextPacket(fx);
  expect(issued.code, issued.stderr).toBe(0);
  const packet = issued.packet as Packet;
  await writeResult(fx.dir, packet, readyBody);
  return { fx, approvedCheckpoint, packet };
}

async function expectRefused(fx: Fixture, label: string): Promise<void> {
  const ledger = await ledgerBytes(fx.dir);
  const out = await submit(fx);
  // The spec names no exit code for this refusal; it must fail with a diagnostic and no transition.
  expect(out.code, `${label}: ${out.stderr}`).not.toBe(0);
  expect(out.stderr.trim(), label).not.toBe('');
  expect(
    (await events(fx.dir)).some((e) => e.to === 'validating'),
    label,
  ).toBe(false);
  expect(ledger.length, label).toBeGreaterThan(0);
}

describe('SPEC-040 AC5: workflow compatibility', () => {
  afterEach(cleanup);

  it('AC5: drive takes a spec with factory checkpoints, including a committed earlier one, to merged', async () => {
    const fx = await approvedFixture();
    // The fixture committed the draft checkpoint; the checkout ledger moves ahead of it.
    expect(JSON.parse(await git(fx.dir, 'show', `HEAD:${CHECKPOINT}`))).toMatchObject({
      state: 'draft',
    });
    const mainLedger = await ledgerBytes(fx.dir);
    const mainCheckpoint = await readCheckpoint(fx.dir);
    const { launcher } = fakeLaunchers(fx);
    const result = await drive(fx, [SPEC], { launcher, transport: recordingTransport() });
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.steps.at(-1)?.state_after).toBe('merged');

    const wt = worktreeOf(fx);
    expect(await expectCurrentCheckpoint(fx, wt)).toMatchObject({ state: 'merged' });
    expect((await ledgerBytes(fx.dir)).equals(mainLedger)).toBe(true);
    expect((await readCheckpoint(fx.dir))?.equals(mainCheckpoint as Buffer)).toBe(true);
  }, 10_000);

  it('AC5: submit and its gate accept the current factory checkpoint and one left behind by the ledger', async () => {
    const current = await implementing();
    const ok = await submit(current.fx);
    expect(ok.code, ok.stderr).toBe(0);
    expect(await expectCurrentCheckpoint(current.fx)).toMatchObject({ state: 'validating' });
    await cleanup();

    const stale = await implementing();
    // The approved-state snapshot is left behind after `next` moved the ledger to implementing.
    await writeFile(join(stale.fx.dir, CHECKPOINT), stale.approvedCheckpoint);
    const progressed = await submit(stale.fx);
    expect(progressed.code, progressed.stderr).toBe(0);
    expect(await expectCurrentCheckpoint(stale.fx)).toMatchObject({ state: 'validating' });
  }, 10_000);

  it('AC5: submit refuses a forged checkpoint and an unrelated dirty file', async () => {
    const forged = await implementing();
    const document = project(await ledgerBytes(forged.fx.dir));
    await writeFile(
      join(forged.fx.dir, CHECKPOINT),
      `${JSON.stringify({ ...document, state: 'awaiting_merge', tip: 'a'.repeat(64) })}\n`,
    );
    await expectRefused(forged.fx, 'forged checkpoint');
    await cleanup();

    const dirty = await implementing();
    await writeFile(join(dirty.fx.dir, 'unrelated-notes.txt'), 'not delivered\n');
    await expectRefused(dirty.fx, 'unrelated dirty file');
  }, 10_000);

  it('AC5: submit refuses an agent commit that changes the checkpoint', async () => {
    const { fx, packet } = await implementing();
    const document = JSON.parse(((await readCheckpoint(fx.dir)) as Buffer).toString('utf8'));
    await commitFiles(
      fx.dir,
      { [CHECKPOINT]: `${JSON.stringify({ ...document, state: 'reviewing' })}\n` },
      `chore(${SPEC}): agent edits the checkpoint`,
    );
    // The result is rebound to the new HEAD so only the checkpoint change differs.
    await writeResult(fx.dir, packet, readyBody);
    await expectRefused(fx, 'agent checkpoint commit');
  }, 10_000);

  it('AC5: the pre-commit hook accepts a staged checkpoint of any verified ledger state and refuses a forged one', async () => {
    const { fx, approvedCheckpoint } = await implementing();
    await git(fx.dir, 'checkout', '-q', '-b', BRANCH);
    const draftCheckpoint = await git(fx.dir, 'show', `HEAD:${CHECKPOINT}`);
    const currentCheckpoint = (await readCheckpoint(fx.dir)) as Buffer;
    expect(JSON.parse(currentCheckpoint.toString('utf8'))).toMatchObject({ state: 'implementing' });
    const forged = JSON.stringify({
      ...JSON.parse(currentCheckpoint.toString('utf8')),
      state: 'merged',
    });

    const cases: Array<[string, string | Buffer, boolean]> = [
      ['current', currentCheckpoint, true],
      ['left behind (approved)', approvedCheckpoint, true],
      ['forged', `${forged}\n`, false],
      [
        'unknown tip',
        `${JSON.stringify({ ...JSON.parse(draftCheckpoint), tip: 'b'.repeat(64) })}\n`,
        false,
      ],
    ];
    for (const [name, content, accepted] of cases) {
      await writeFile(join(fx.dir, CHECKPOINT), content);
      await git(fx.dir, 'add', CHECKPOINT);
      const out = await raw(fx.dir, fx.env, [], preCommit);
      if (accepted) expect(out.code, `${name}: ${out.stderr}`).toBe(0);
      else {
        expect(out.code, name).not.toBe(0);
        expect((out.stderr + out.stdout).toLowerCase(), name).toContain('checkpoint');
      }
    }
  }, 10_000);
});
