import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '../SPEC-018/support.ts';
import { expectRefusals, harness } from './support.ts';

const AT = '2026-12-20T12:00:00Z';
const TEXT = 'CI run 210 of the reviewed head is not successful';

describe('SPEC-061 AC3: the whole run must be green', () => {
  afterEach(cleanup);

  it('AC3: drive refuses run 210 when its gate and commits pass but the run does not', async () => {
    const h = await harness({ runs: [] });
    await expectRefusals(
      h,
      [
        {
          label: '(a) red branch-policy, conclusion failure',
          scenario: {
            runs: [
              {
                number: 210,
                startedAt: AT,
                conclusion: 'failure',
                checks: [
                  { name: 'gate', completedAt: AT },
                  { name: 'commits', completedAt: AT },
                  { name: 'branch-policy', conclusion: 'failure', completedAt: AT },
                ],
              },
            ],
          },
          text: TEXT,
        },
        {
          label: '(b) status in_progress',
          scenario: {
            runs: [
              {
                number: 210,
                startedAt: AT,
                status: 'in_progress',
                checks: [
                  { name: 'gate', completedAt: AT },
                  { name: 'commits', completedAt: AT },
                  { name: 'branch-policy', status: 'in_progress' },
                ],
              },
            ],
          },
          text: TEXT,
        },
      ],
      expect,
    );
  });
});
