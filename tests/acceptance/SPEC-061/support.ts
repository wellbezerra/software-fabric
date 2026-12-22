// SPEC-061 harness: a fake GitHub REST API behind `GitHubDelivery.requiredChecks`, written from the
// spec's Contracts section only. The rest of the delivery is SPEC-018's recording transport.
import { GitHubDelivery, type PullRequest } from '../../../src/github/index.ts';
import {
  approvedFixture,
  BRANCH,
  type DriveResult,
  drive,
  type Fixture,
  fakeLaunchers,
  ledgerBytes,
  OWNER,
  REPO,
  REPOSITORY,
  recordingTransport,
  SPEC,
  TOKEN,
  worktreeOf,
} from '../SPEC-018/support.ts';

export const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
export const CI_PATH = '.github/workflows/ci.yml';
export const CI_APP = { id: 15368, slug: 'github-actions' };
export const DEVELOP_CI_SHA = 'a'.repeat(40);
export const OTHER_CI_SHA = 'b'.repeat(40);

export const refusal = (name: 'gate' | 'commits') =>
  `Required GitHub Actions check ${name} is missing, ambiguous or unsuccessful`;

type Conclusion = 'success' | 'failure' | 'cancelled' | null;
type Status = 'queued' | 'in_progress' | 'completed';

export interface CheckSpec {
  name: string;
  status?: Status;
  conclusion?: Conclusion;
  app?: { id: number; slug: string };
  /** Defaults to the check suite of the run that owns it. */
  suite?: number;
  completedAt?: string;
}

export interface RunSpec {
  number: number;
  status?: Status;
  conclusion?: Conclusion;
  branch?: string;
  event?: string;
  repository?: string;
  headRepository?: string;
  startedAt: string;
  attempt?: number;
  checks: CheckSpec[];
}

export interface Scenario {
  runs: RunSpec[];
  /** Checks that belong to no listed run. */
  extraChecks?: CheckSpec[];
  /** The blob sha of ci.yml at the head; defaults to develop's. */
  headCiSha?: string;
  /** Lists the check runs in the reverse of run order. */
  reverseChecks?: boolean;
}

/** Check suite id of a run's checks. */
export const suiteOf = (run: number) => 7000 + run;

/** A run whose gate, commits and branch-policy all pass and which concluded with success. */
export function greenRun(number: number, startedAt: string, extra: Partial<RunSpec> = {}): RunSpec {
  return {
    number,
    startedAt,
    checks: [
      { name: 'gate', completedAt: startedAt },
      { name: 'commits', completedAt: startedAt },
      { name: 'branch-policy', completedAt: startedAt },
    ],
    ...extra,
  };
}

/** A completed failed run whose gate is red and whose other checks are green. */
export function redGateRun(number: number, startedAt: string): RunSpec {
  return {
    number,
    startedAt,
    conclusion: 'failure',
    checks: [
      { name: 'gate', conclusion: 'failure', completedAt: startedAt },
      { name: 'commits', completedAt: startedAt },
      { name: 'branch-policy', completedAt: startedAt },
    ],
  };
}

function page<T>(items: T[], params: URLSearchParams): T[] {
  const perPage = Number(params.get('per_page') ?? '30');
  const index = Number(params.get('page') ?? '1');
  return items.slice((index - 1) * perPage, index * perPage);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/**
 * A fake fetcher. It honours the documented filters of the GitHub REST API (head_sha, branch,
 * event, status, check_name, app_id, per_page and page) and answers anything else with 404.
 */
export function fakeGitHub(state: { scenario: Scenario; head: string }) {
  const requests: { method: string; url: string }[] = [];
  let checkId = 1;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    requests.push({ method, url: url.toString() });
    if (method !== 'GET' || !url.toString().startsWith(`${API}/`)) {
      return json({ message: 'Not Found' }, 404);
    }
    const path = url.pathname.slice(new URL(API).pathname.length);
    const params = url.searchParams;
    const { scenario, head } = state;
    if (path === `/actions/workflows/ci.yml/runs`) {
      let runs = scenario.runs.map((run) => ({
        id: 900000 + run.number,
        name: 'CI',
        workflow_id: 55,
        run_number: run.number,
        run_attempt: run.attempt ?? 1,
        status: run.status ?? 'completed',
        conclusion:
          run.conclusion !== undefined
            ? run.conclusion
            : (run.status ?? 'completed') === 'completed'
              ? 'success'
              : null,
        check_suite_id: suiteOf(run.number),
        head_sha: head,
        head_branch: run.branch ?? BRANCH,
        event: run.event ?? 'pull_request',
        path: CI_PATH,
        repository: { full_name: run.repository ?? REPOSITORY },
        head_repository: { full_name: run.headRepository ?? REPOSITORY },
        created_at: run.startedAt,
        run_started_at: run.startedAt,
        updated_at: run.startedAt,
      }));
      const sha = params.get('head_sha');
      if (sha) runs = runs.filter((r) => r.head_sha === sha);
      const branch = params.get('branch');
      if (branch) runs = runs.filter((r) => r.head_branch === branch);
      const event = params.get('event');
      if (event) runs = runs.filter((r) => r.event === event);
      const status = params.get('status');
      if (status) runs = runs.filter((r) => r.status === status || r.conclusion === status);
      return json({ total_count: runs.length, workflow_runs: page(runs, params) });
    }
    if (path === `/commits/${head}/check-runs`) {
      const own = scenario.runs.flatMap((run) =>
        run.checks.map((check) => ({ check, suite: check.suite ?? suiteOf(run.number) })),
      );
      const extra = (scenario.extraChecks ?? []).map((check) => ({
        check,
        suite: check.suite ?? 8999,
      }));
      let checks = [...own, ...extra].map(({ check, suite }) => {
        const status = check.status ?? 'completed';
        return {
          id: checkId++,
          name: check.name,
          status,
          conclusion:
            check.conclusion !== undefined
              ? check.conclusion
              : status === 'completed'
                ? 'success'
                : null,
          head_sha: head,
          check_suite: { id: suite },
          app: check.app ?? CI_APP,
          started_at: check.completedAt ?? null,
          completed_at: status === 'completed' ? (check.completedAt ?? null) : null,
        };
      });
      if (scenario.reverseChecks) checks.reverse();
      const name = params.get('check_name');
      if (name) checks = checks.filter((c) => c.name === name);
      const status = params.get('status');
      if (status) checks = checks.filter((c) => c.status === status);
      const app = params.get('app_id');
      if (app) checks = checks.filter((c) => String(c.app.id) === app);
      return json({ total_count: checks.length, check_runs: page(checks, params) });
    }
    if (path === `/contents/${CI_PATH}`) {
      const ref = params.get('ref');
      if (ref === 'develop') return json({ sha: DEVELOP_CI_SHA, path: CI_PATH });
      if (ref === head) return json({ sha: scenario.headCiSha ?? DEVELOP_CI_SHA, path: CI_PATH });
    }
    return json({ message: 'Not Found' }, 404);
  }) as typeof fetch;
  return { fetcher, requests };
}

export interface Harness {
  fx: Fixture;
  state: { scenario: Scenario; head: string };
  log: string[];
  merges: { number: number; sha: string }[];
  heads: string[];
  requests: { method: string; url: string }[];
  run(): Promise<DriveResult>;
}

/** An approved fixture whose transport takes required checks from a real GitHubDelivery. */
export async function harness(scenario: Scenario): Promise<Harness> {
  const fx = await approvedFixture();
  const state = { scenario, head: '' };
  const { fetcher, requests } = fakeGitHub(state);
  const github = new GitHubDelivery(
    fx.dir,
    { owner: OWNER, repo: REPO, appId: 1234 },
    TOKEN,
    fetcher,
  );
  const log: string[] = [];
  const merges: { number: number; sha: string }[] = [];
  const heads: string[] = [];
  const base = { ...(recordingTransport(log) as object) } as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >;
  const transport = {
    ...base,
    requiredChecks: (pr: PullRequest) => {
      log.push('requiredChecks');
      state.head = pr.headSha;
      heads.push(pr.headSha);
      return github.requiredChecks(pr);
    },
    merge: (number: number, sha: string) => {
      merges.push({ number, sha });
      return base.merge?.(number, sha);
    },
  };
  const { launcher } = fakeLaunchers(fx);
  return {
    fx,
    state,
    log,
    merges,
    heads,
    requests,
    run: () => drive(fx, [SPEC], { launcher, transport }),
  };
}

export async function ledgers(fx: Fixture): Promise<string[]> {
  return [
    (await ledgerBytes(fx.dir)).toString('base64'),
    (await ledgerBytes(worktreeOf(fx))).toString('base64'),
  ];
}

/** The ledger events of the spec checkout. */
export async function events(fx: Fixture): Promise<Record<string, unknown>[]> {
  const text = (await ledgerBytes(worktreeOf(fx))).toString('utf8').trim();
  return text === '' ? [] : text.split('\n').map((line) => JSON.parse(line));
}

/**
 * Takes the fixture to awaiting_merge with a refusing scenario, then runs drive once per case
 * with the same transport and checks that each run is refused with its text and changes nothing.
 */
export async function expectRefusals(
  h: Harness,
  cases: { label: string; scenario: Scenario; text: string }[],
  expect: typeof import('vitest').expect,
): Promise<void> {
  const first = cases[0];
  if (!first) throw new Error('no cases');
  h.state.scenario = first.scenario;
  const setup = await h.run();
  expect(setup.exitCode, `${first.label} (setup): ${setup.stderr}`).toBe(1);
  expect(setup.stderr, first.label).toContain(first.text);
  expect(h.log, first.label).not.toContain('postMergeGate');
  expect(h.log, first.label).not.toContain('merge');
  expect((await events(h.fx)).at(-1), first.label).toMatchObject({ to: 'awaiting_merge' });
  for (const item of cases) {
    h.state.scenario = item.scenario;
    const before = await ledgers(h.fx);
    const mark = h.log.length;
    const result = await h.run();
    expect(result.exitCode, `${item.label}: ${result.stderr}`).toBe(1);
    expect(result.stderr, item.label).toContain(item.text);
    const calls = h.log.slice(mark);
    expect(calls, item.label).toContain('requiredChecks');
    expect(calls, item.label).not.toContain('postMergeGate');
    expect(calls, item.label).not.toContain('merge');
    expect(await ledgers(h.fx), item.label).toEqual(before);
  }
  expect(h.merges).toEqual([]);
  expect(h.requests.every((r) => r.method === 'GET')).toBe(true);
}
