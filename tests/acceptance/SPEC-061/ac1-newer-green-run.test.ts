import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '../SPEC-018/support.ts';
import { events, greenRun, harness, type RunSpec, redGateRun } from './support.ts';

const runs: Record<number, RunSpec> = {
  206: redGateRun(206, '2026-12-20T10:00:00Z'),
  209: redGateRun(209, '2026-12-20T11:00:00Z'),
  210: greenRun(210, '2026-12-20T12:00:00Z'),
};

describe('SPEC-061 AC1: a newer green run supersedes older red ones', () => {
  afterEach(cleanup);

  for (const [order, reverseChecks] of [
    [[209, 210, 206], true],
    [[210, 206, 209], false],
  ] as const) {
    it(`AC1: drive merges the reviewed head with runs listed as ${order.join(', ')}`, async () => {
      const h = await harness({ runs: order.map((n) => runs[n] as RunSpec), reverseChecks });
      const result = await h.run();

      expect(result.exitCode, result.stderr).toBe(0);
      expect(result.steps.at(-1)?.state_after).toBe('merged');
      expect(h.log.filter((name) => name === 'merge')).toHaveLength(1);
      expect(h.merges).toHaveLength(1);
      expect(h.merges[0]?.sha).toBe(h.heads.at(-1));
      expect(h.requests.every((r) => r.method === 'GET')).toBe(true);
      expect((await events(h.fx)).at(-1)).toMatchObject({ to: 'merged' });
    });
  }
});
