import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, cli, fixture, SPEC } from '../SPEC-018/support.ts';
import {
  commitFiles,
  events,
  nextPacket,
  type Packet,
  readyBody,
  rejectedBody,
  submit,
  validatedBody,
  writeResult,
} from '../SPEC-029/support.ts';
import { expectCurrentCheckpoint, type Fixture, type Projection, tryApprove } from './support.ts';

describe('SPEC-019 AC1: latest verified snapshot', () => {
  // One fresh spec walks a sequence of legal transitions, including a two-event recovery. The
  // fixture opens in a setup hook; each case then runs the next batch on it, in order, and checks
  // that one schema-valid checkpoint matches the verified tip after every batch.
  let fx: Fixture;
  let root: string;
  let final: Projection;
  const states: string[] = [];
  const check = async () => {
    const projection = await expectCurrentCheckpoint(root);
    states.push(String(projection.state));
    return projection;
  };

  beforeAll(async () => {
    fx = await fixture();
    root = fx.dir;
  }, 60_000);
  afterAll(cleanup);

  it('AC1: the fresh draft and its approval each leave one checkpoint matching the verified tip', async () => {
    // new: draft
    await check();
    // approve: approved
    const approved = await tryApprove(fx);
    expect(approved.code, approved.stderr).toBe(0);
    await check();
  }, 10_000);

  it('AC1: the implementer assignment and its READY delivery each leave one checkpoint matching the verified tip', async () => {
    const impl = await nextPacket(fx);
    expect(impl.code, impl.stderr).toBe(0);
    await check();
    await writeResult(root, impl.packet as Packet, readyBody);
    const ready = await submit(fx);
    expect(ready.code, ready.stderr).toBe(0);
    await check();
  }, 10_000);

  it('AC1: a rejected validation leaves one checkpoint matching the verified blocked tip', async () => {
    const validator = await nextPacket(fx);
    expect(validator.code, validator.stderr).toBe(0);
    await commitFiles(
      root,
      { [`tests/acceptance/${SPEC}/round-one.test.ts`]: '// round one\n' },
      `test(${SPEC}): round one acceptance`,
    );
    await writeResult(root, validator.packet as Packet, await rejectedBody(root));
    const rejected = await submit(fx);
    expect(rejected.code).toBe(1);
    await check();
  }, 10_000);

  it('AC1: a two-event recovery batch leaves one checkpoint showing only its final event', async () => {
    // recovery: one submit appends two events; the checkpoint shows only the final one
    const before = (await events(root)).length;
    const recover = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(recover.code, recover.stderr).toBe(0);
    await check();
    await commitFiles(
      root,
      { [`tests/acceptance/${SPEC}/recovered.test.ts`]: '// recovered\n' },
      `test(${SPEC}): recover acceptance`,
    );
    await writeResult(root, recover.packet as Packet, await validatedBody(root));
    const recovered = await submit(fx);
    expect(recovered.code, recovered.stderr).toBe(0);
    const added = (await events(root)).slice(before);
    expect(added.map((event) => [event.from, event.to])).toEqual([
      ['blocked', 'validating'],
      ['validating', 'reviewing'],
    ]);
    final = await check();
    expect(final).toMatchObject({ state: 'reviewing', round: 2 });
    expect(final.ts).toBe((added.at(-1) as Record<string, unknown>).ts);
  }, 10_000);

  it('AC1: the checkpoints covered every state of the sequence and the final one matches factory status', async () => {
    expect(states).toEqual(
      expect.arrayContaining(['draft', 'approved', 'validating', 'blocked', 'reviewing']),
    );

    // The snapshot uses the same values as factory status.
    const status = await cli(fx, ['status', SPEC]);
    expect(status.code, status.stderr).toBe(0);
    const reported = JSON.parse(status.stdout) as Record<string, unknown>;
    expect(reported.state).toBe(final.state);
    expect(reported.tip).toBe(final.tip);
    for (const field of ['spec', 'issue', 'round'] as const)
      if (field in reported) expect(reported[field]).toEqual(final[field]);
  }, 10_000);
});
