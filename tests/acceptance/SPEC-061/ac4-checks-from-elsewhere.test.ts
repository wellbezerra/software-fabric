import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '../SPEC-018/support.ts';
import {
  CI_APP,
  expectRefusals,
  greenRun,
  harness,
  OTHER_CI_SHA,
  redGateRun,
  refusal,
  type Scenario,
} from './support.ts';

const AT = '2026-12-20T14:00:00Z';
const ac1Runs = [
  redGateRun(206, '2026-12-20T10:00:00Z'),
  redGateRun(209, '2026-12-20T11:00:00Z'),
  greenRun(210, '2026-12-20T12:00:00Z'),
];

const cases: { label: string; scenario: Scenario }[] = [
  {
    label: '(a) green gate of another app',
    scenario: {
      runs: ac1Runs,
      extraChecks: [
        { name: 'gate', app: { id: 424242, slug: 'other-app' }, suite: 8999, completedAt: AT },
      ],
    },
  },
  {
    label: '(b) green GitHub Actions gate in a suite of no listed run',
    scenario: {
      runs: ac1Runs,
      extraChecks: [{ name: 'gate', app: CI_APP, suite: 8998, completedAt: AT }],
    },
  },
  {
    label: '(c) green run 211 on another branch',
    scenario: { runs: [...ac1Runs, greenRun(211, AT, { branch: 'spec/999-elsewhere' })] },
  },
  {
    label: '(d) ci.yml at the head differs from develop',
    scenario: { runs: ac1Runs, headCiSha: OTHER_CI_SHA },
  },
];

describe('SPEC-061 AC4: checks from elsewhere still refuse', () => {
  afterEach(cleanup);

  it('AC4: drive refuses naming gate and posts, merges and records nothing', async () => {
    const h = await harness({ runs: [] });
    await expectRefusals(
      h,
      cases.map((c) => ({ ...c, text: refusal('gate') })),
      expect,
    );
  });
});
