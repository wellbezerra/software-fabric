import { afterEach, describe, expect, it } from 'vitest';
import {
  blockedByValidation,
  cleanup,
  drive,
  type Fixture,
  fakeLaunchers,
  nextPacket,
  openFixture,
  recordingTransport,
  SPEC,
} from './support.ts';

const USAGE: { name: string; args: string[] }[] = [
  { name: 'an unknown class', args: ['--recover', 'bogus'] },
  { name: 'a missing value', args: ['--recover'] },
];

async function stateFixture(state: 'approved' | 'blocked'): Promise<Fixture> {
  const fx = await openFixture();
  if (state === 'blocked') await blockedByValidation(fx);
  return fx;
}

describe('SPEC-029 AC7: usage', () => {
  afterEach(cleanup);

  for (const state of ['approved', 'blocked'] as const) {
    it(`AC7: next exits 2 and names the problem for usage errors on a ${state} spec`, async () => {
      const fx = await stateFixture(state);
      for (const usage of USAGE) {
        const result = await nextPacket(fx, usage.args);
        expect(result.code, usage.name).toBe(2);
        expect(result.stderr, usage.name).toMatch(/recover/i);
        expect(result.packet, usage.name).toBeUndefined();
      }
    }, 10_000);

    it(`AC7: drive exits 2 and starts no session for usage errors on a ${state} spec`, async () => {
      const fx = await stateFixture(state);
      for (const usage of USAGE) {
        const launcher = fakeLaunchers(fx);
        const result = await drive(fx, [SPEC, ...usage.args], {
          launcher: launcher.launcher,
          transport: recordingTransport(),
        });
        expect(result.exitCode, usage.name).toBe(2);
        expect(`${result.error ?? ''}\n${result.stderr}`, usage.name).toMatch(/recover/i);
        expect(launcher.calls, usage.name).toHaveLength(0);
      }
    }, 10_000);
  }
});
