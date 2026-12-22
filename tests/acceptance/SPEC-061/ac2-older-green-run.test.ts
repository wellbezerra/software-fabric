import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '../SPEC-018/support.ts';
import { expectRefusals, greenRun, harness, type RunSpec, redGateRun, refusal } from './support.ts';

const AT = '2026-12-20T11:00:00Z';
// Run 206 was re-run after run 209 started: its times are the latest, its number the lowest.
const rerun206 = greenRun(206, '2026-12-20T13:00:00Z', { attempt: 2 });

const variants: { label: string; run209: RunSpec; text: string }[] = [
  { label: '(a) red gate', run209: redGateRun(209, AT), text: refusal('gate') },
  {
    label: '(b) red commits',
    run209: {
      number: 209,
      startedAt: AT,
      conclusion: 'failure',
      checks: [
        { name: 'gate', completedAt: AT },
        { name: 'commits', conclusion: 'failure', completedAt: AT },
        { name: 'branch-policy', completedAt: AT },
      ],
    },
    text: refusal('commits'),
  },
  {
    label: '(c) gate in progress',
    run209: {
      number: 209,
      startedAt: AT,
      status: 'in_progress',
      checks: [
        { name: 'gate', status: 'in_progress' },
        { name: 'commits', completedAt: AT },
        { name: 'branch-policy', completedAt: AT },
      ],
    },
    text: refusal('gate'),
  },
  {
    label: '(d) both checks cancelled',
    run209: {
      number: 209,
      startedAt: AT,
      conclusion: 'cancelled',
      checks: [
        { name: 'gate', conclusion: 'cancelled', completedAt: AT },
        { name: 'commits', conclusion: 'cancelled', completedAt: AT },
        { name: 'branch-policy', conclusion: 'cancelled', completedAt: AT },
      ],
    },
    text: refusal('gate'),
  },
  {
    label: '(e) no check yet',
    run209: { number: 209, startedAt: AT, status: 'queued', checks: [] },
    text: refusal('gate'),
  },
];

describe('SPEC-061 AC2: an older green run never replaces a newer one', () => {
  afterEach(cleanup);

  it('AC2: drive refuses on each current run 209 and posts, merges and records nothing', async () => {
    const h = await harness({ runs: [] });
    await expectRefusals(
      h,
      variants.map((v) => ({
        label: v.label,
        scenario: { runs: [rerun206, v.run209] },
        text: v.text,
      })),
      expect,
    );
  });
});
