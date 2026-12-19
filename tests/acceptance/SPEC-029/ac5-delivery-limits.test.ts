import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  commitFiles,
  ledgerBytes,
  nextPacket,
  openFixture,
  type Packet,
  SPEC,
  submit,
  validatedBody,
  writeResult,
} from './support.ts';

/** A test recovery packet issued from a blocked spec; the returned fixture is a fresh repository. */
async function issueTestRecovery() {
  const fx = await openFixture();
  await blockedByValidation(fx);
  const issued = await nextPacket(fx, ['--recover', 'test', '--rail', 'openai']);
  expect(issued.code, issued.stderr).toBe(0);
  return { fx, packet: issued.packet as Packet };
}

describe('SPEC-029 AC5: recovery delivery limits', () => {
  afterEach(cleanup);

  it('AC5: a test recovery commit that touches a file outside the acceptance directory is refused with exit 1 and nothing appended', async () => {
    const { fx, packet } = await issueTestRecovery();
    await commitFiles(
      fx.dir,
      { 'outside.txt': 'outside the acceptance directory\n' },
      'feat(SPEC-018): outside file',
    );
    await writeResult(fx.dir, packet, await validatedBody(fx.dir));
    const bytes = await ledgerBytes(fx.dir);

    const submitted = await submit(fx);
    expect(submitted.code).toBe(1);
    expect(submitted.stderr.length).toBeGreaterThan(0);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);

  it('AC5: a test recovery commit that mixes an acceptance file with an outside file is refused with exit 1 and nothing appended', async () => {
    const { fx, packet } = await issueTestRecovery();
    await commitFiles(
      fx.dir,
      {
        [`tests/acceptance/${SPEC}/mixed.test.ts`]: '// mixed\n',
        'outside.txt': 'outside\n',
      },
      'test(SPEC-018): mixed delivery',
    );
    await writeResult(fx.dir, packet, await validatedBody(fx.dir));
    const bytes = await ledgerBytes(fx.dir);

    const submitted = await submit(fx);
    expect(submitted.code).toBe(1);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);

  it('AC5: a test recovery result that leaves HEAD unchanged is refused with exit 1 and nothing appended', async () => {
    const { fx, packet } = await issueTestRecovery();
    expect(packet.base_sha).toMatch(/^[0-9a-f]{40}$/);
    // No commit: the result names the unchanged HEAD.
    await writeResult(fx.dir, packet, await validatedBody(fx.dir));
    const bytes = await ledgerBytes(fx.dir);

    const submitted = await submit(fx);
    expect(submitted.code).toBe(1);
    expect(submitted.stderr.length).toBeGreaterThan(0);
    expect(await ledgerBytes(fx.dir)).toEqual(bytes);
  }, 10_000);
});
