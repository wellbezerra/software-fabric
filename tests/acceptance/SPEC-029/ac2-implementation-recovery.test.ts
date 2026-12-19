import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  events,
  head,
  implementerBlockedByGate,
  nextPacket,
  openFixture,
  type Packet,
  SPEC,
  submit,
  writeResult,
} from './support.ts';

const FIX_FILE = 'src/recovered.ts';

/** The recovered implementer's delivery: a corrected src file, a declared path, a passing fast gate. */
async function deliverFix(fx: Parameters<typeof submit>[0], packet: Packet) {
  await commitFiles(
    fx.dir,
    { [FIX_FILE]: 'export const recovered = true;\n' },
    `fix(${SPEC}): correct implementation`,
  );
  const delivered = await head(fx.dir);
  await writeResult(fx.dir, packet, {
    status: 'READY',
    files: [FIX_FILE],
    gates: [{ name: 'gate:fast', status: 'pass' }],
    deviations: [],
  });
  const submitted = await submit(fx, [], { GATE_EXIT: '0' });
  expect(submitted.code, submitted.stderr).toBe(0);
  return delivered;
}

describe('SPEC-029 AC2: implementation recovery', () => {
  afterEach(cleanup);

  it('AC2: a block from implementing resumes through next --recover implementation, and the submit appends blocked to implementing and the fast gate outcome in one write', async () => {
    const fx = await openFixture();
    await implementerBlockedByGate(fx);
    const before = await events(fx.dir);

    const issued = await nextPacket(fx, ['--recover', 'implementation']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(issued.packet).toMatchObject({
      role: 'implementer',
      recover: 'implementation',
      writes: ['src/**'],
    });

    const delivered = await deliverFix(fx, issued.packet as Packet);
    const added = (await events(fx.dir)).slice(before.length);
    expect(added).toHaveLength(2);
    expect(added[0]).toMatchObject({
      from: 'blocked',
      to: 'implementing',
    });
    const resume = added[0];
    if (resume && 'failure' in resume) {
      expect(resume.failure).toBe('implementation');
    }
    expect(added[1]).toMatchObject({
      from: 'implementing',
      to: 'validating',
      gate: 'gate:fast',
      exit_code: 0,
      sha: delivered,
      deviations: [],
    });
  }, 10_000);

  it('AC2: a block classified implementation from validating resumes through next --recover implementation with the same two-event write', async () => {
    const fx = await openFixture();
    await blockedByValidation(fx, ['--failure', 'implementation']);
    expect((await events(fx.dir)).at(-1)).toMatchObject({
      to: 'blocked',
      failure: 'implementation',
    });
    const before = await events(fx.dir);

    const issued = await nextPacket(fx, ['--recover', 'implementation']);
    expect(issued.code, issued.stderr).toBe(0);
    expect(issued.packet).toMatchObject({ role: 'implementer', recover: 'implementation' });

    const delivered = await deliverFix(fx, issued.packet as Packet);
    const added = (await events(fx.dir)).slice(before.length);
    expect(added).toHaveLength(2);
    expect(added[0]).toMatchObject({
      from: 'blocked',
      to: 'implementing',
      failure: 'implementation',
    });
    expect(added[1]).toMatchObject({
      from: 'implementing',
      to: 'validating',
      gate: 'gate:fast',
      exit_code: 0,
      sha: delivered,
    });
  }, 10_000);
});
