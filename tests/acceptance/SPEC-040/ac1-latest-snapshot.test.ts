import { afterEach, describe, expect, it } from 'vitest';
import { fixture } from '../SPEC-018/support.ts';
import {
  approveWith,
  cleanup,
  commitFiles,
  events,
  expectCurrentCheckpoint,
  type Fixture,
  nextPacket,
  type Packet,
  readyBody,
  rejectedBody,
  run,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

const GATE =
  "import { appendFileSync, mkdirSync } from 'node:fs';\nmkdirSync('.factory', { recursive: true });\nappendFileSync('.factory/gates.log', process.argv[2] + '\\n');\nprocess.exit(Number(process.env.GATE_EXIT ?? 0));\n";

/** Runs one factory step and returns how many events it appended. */
async function appended(fx: Fixture, step: () => Promise<{ code: number; stderr: string }>) {
  const before = (await events(fx.dir)).length;
  const out = await step();
  return { out, added: (await events(fx.dir)).length - before };
}

describe('SPEC-040 AC1: latest verified snapshot', () => {
  afterEach(cleanup);

  it('AC1: after every batch, including a two-event recovery, one schema-valid checkpoint matches the verified tip and status', async () => {
    // A fresh spec: `new` appends the draft event (SPEC-018 harness).
    const fx = await fixture();
    expect(await expectCurrentCheckpoint(fx)).toMatchObject({
      spec: SPEC,
      issue: 22,
      state: 'draft',
      round: null,
    });
    await commitFiles(fx.dir, { 'gate.js': GATE }, 'test: gate exit follows GATE_EXIT');

    const approval = await appended(fx, () => approveWith(fx));
    expect(approval.out.code, approval.out.stderr).toBe(0);
    expect(approval.added).toBe(1);
    expect(await expectCurrentCheckpoint(fx)).toMatchObject({ state: 'approved', round: null });

    // Implementation: `next` starts it, `submit` hands it to validation.
    let packet: Packet | undefined;
    const start = await appended(fx, async () => {
      const issued = await nextPacket(fx);
      packet = issued.packet;
      return issued;
    });
    expect(start.out.code, start.out.stderr).toBe(0);
    expect(start.added).toBe(1);
    expect(await expectCurrentCheckpoint(fx)).toMatchObject({ state: 'implementing' });
    await writeResult(fx.dir, packet as Packet, readyBody);
    const ready = await appended(fx, () => submit(fx));
    expect(ready.out.code, ready.out.stderr).toBe(0);
    expect(ready.added).toBe(1);
    expect(await expectCurrentCheckpoint(fx)).toMatchObject({ state: 'validating' });

    // A rejected validation blocks the spec.
    const validator = await nextPacket(fx);
    expect(validator.code, validator.stderr).toBe(0);
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/round-one.test.ts`]: '// round one\n' },
      `test(${SPEC}): round one acceptance`,
    );
    await writeResult(fx.dir, validator.packet as Packet, await rejectedBody(fx.dir));
    const rejected = await appended(fx, () => submit(fx, ['--failure', 'test']));
    expect(rejected.out.code).toBe(1);
    expect(rejected.added).toBeGreaterThanOrEqual(1);
    const blocked = await expectCurrentCheckpoint(fx);
    expect(blocked).toMatchObject({ state: 'blocked' });
    expect(typeof blocked.round).toBe('number');

    // A test recovery: one submit appends two events; the checkpoint shows the final one.
    const recovery = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
    expect(recovery.code, recovery.stderr).toBe(0);
    await commitFiles(
      fx.dir,
      { [`tests/acceptance/${SPEC}/recovered.test.ts`]: '// recovered acceptance\n' },
      `test(${SPEC}): recover acceptance evidence`,
    );
    await writeResult(fx.dir, recovery.packet as Packet, await validatedBody(fx.dir));
    const recovered = await appended(fx, () => submit(fx));
    expect(recovered.out.code, recovered.out.stderr).toBe(0);
    expect(recovered.added).toBe(2);
    const list = await events(fx.dir);
    expect(list.at(-2)).toMatchObject({ from: 'blocked', to: 'validating' });
    expect(list.at(-1)).toMatchObject({ from: 'validating', to: 'reviewing' });

    const final = await expectCurrentCheckpoint(fx);
    expect(final).toMatchObject({ state: 'reviewing', round: list.at(-1)?.round });
    expect(final.round).toBe((blocked.round as number) + 1);
    expect(final.ts).toBe(list.at(-1)?.ts);
    // The tip is the final event's line, not the intermediate recovery event's.
    expect(final.tip).not.toBe(list.at(-1)?.prev);

    const verified = await run(fx, ['ledger', 'verify', SPEC]);
    expect(verified.code, verified.stderr).toBe(0);
  }, 10_000);
});
