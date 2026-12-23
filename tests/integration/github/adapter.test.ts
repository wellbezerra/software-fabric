import { describe, expect, it } from 'vitest';
import { GitHubDelivery } from '../../../src/github/index.ts';

const config = { owner: 'acme', repo: 'widgets', appId: 42 };
const token = 'launcher-supplied-value-123';
const sha = 'a'.repeat(40);
const merged = 'b'.repeat(40);
const branch = 'spec/001-fixture';
const prefix = '/repos/acme/widgets';

interface Call {
  method: string;
  path: string;
  body?: unknown;
  auth: string | null;
}

type Handler = (call: Call) => unknown;

function server(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url);
    const call: Call = {
      method: init.method ?? 'GET',
      path: pathname + search,
      auth: new Headers(init.headers).get('authorization'),
      ...(init.body ? { body: JSON.parse(init.body as string) } : {}),
    };
    calls.push(call);
    const key = Object.keys(routes).find((k) => `${call.method} ${call.path}`.startsWith(k));
    if (!key) return new Response('{}', { status: 404 });
    const value = (routes[key] as Handler)(call);
    if (value instanceof Response) return value;
    return new Response(JSON.stringify(value), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

const identity: Record<string, Handler> = {
  'POST /graphql': () => ({ data: { viewer: { login: 'factory-app[bot]' } } }),
  'GET /apps/factory-app': () => ({ id: 42, slug: 'factory-app' }),
  'GET /installation/repositories': () => ({ repositories: [{ full_name: 'acme/widgets' }] }),
};

function adapter(routes: Record<string, Handler>) {
  const s = server({ ...identity, ...routes });
  return { ...s, delivery: new GitHubDelivery('/nonexistent', config, token, s.fetcher) };
}

const run = (over: Record<string, unknown> = {}) => ({
  run_number: 1,
  status: 'completed',
  conclusion: 'success',
  check_suite_id: 9,
  head_sha: sha,
  head_branch: branch,
  event: 'pull_request',
  path: '.github/workflows/ci.yml',
  head_repository: { full_name: 'acme/widgets' },
  repository: { full_name: 'acme/widgets' },
  ...over,
});
const check = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  head_sha: sha,
  conclusion: 'success',
  status: 'completed',
  check_suite: { id: 9 },
  app: { id: 15368, slug: 'github-actions' },
  ...over,
});
const pr = {
  number: 1,
  head: { ref: branch, sha, repo: { full_name: 'acme/widgets' } },
  base: { ref: 'develop', repo: { full_name: 'acme/widgets' } },
  body: 'Closes #10',
  state: 'open',
  merged: false,
  merge_commit_sha: null,
};
const prView = {
  number: 1,
  headRepository: 'acme/widgets',
  baseRepository: 'acme/widgets',
  headRef: branch,
  baseRef: 'develop',
  headSha: sha,
  body: 'Closes #10',
  state: 'open' as const,
  merged: false,
  mergeSha: null,
};

function checksRoutes(
  runs: unknown[],
  checks: unknown[],
  baseSha = 'c'.repeat(40),
  headSha = baseSha,
) {
  return {
    'GET /repos/acme/widgets/actions/workflows/ci.yml/runs': () => ({
      total_count: runs.length,
      workflow_runs: runs,
    }),
    'GET /repos/acme/widgets/contents/.github/workflows/ci.yml?ref=develop': () => ({
      sha: baseSha,
    }),
    [`GET /repos/acme/widgets/contents/.github/workflows/ci.yml?ref=${sha}`]: () => ({
      sha: headSha,
    }),
    [`GET ${prefix}/commits/${sha}/check-runs`]: () => ({
      total_count: checks.length,
      check_runs: checks,
    }),
  };
}

describe('GitHubDelivery requiredChecks', () => {
  it('trusts CI from the GitHub Actions app on the reviewed head', async () => {
    const { delivery } = adapter(checksRoutes([run()], [check('gate'), check('commits')]));
    await delivery.verifyIdentity(config);
    expect(await delivery.requiredChecks(prView)).toEqual([
      { name: 'gate', headSha: sha, conclusion: 'success', trusted: true },
      { name: 'commits', headSha: sha, conclusion: 'success', trusted: true },
    ]);
  });

  it('marks an untrusted app, a foreign suite and a modified workflow untrusted', async () => {
    const cases = [
      checksRoutes([run()], [check('gate', { app: { id: 1, slug: 'evil' } })]),
      checksRoutes([run({ check_suite_id: 5 })], [check('gate')]),
      checksRoutes([run()], [check('gate')], 'c'.repeat(40), 'd'.repeat(40)),
      checksRoutes([run({ head_repository: { full_name: 'fork/widgets' } })], [check('gate')]),
    ];
    for (const routes of cases) {
      const { delivery } = adapter(routes);
      await delivery.verifyIdentity(config);
      const [result] = await delivery.requiredChecks(prView);
      expect(result?.trusted).toBe(false);
    }
  });

  it('reports a wrong head SHA, a failure and a pending check without success', async () => {
    const { delivery } = adapter(
      checksRoutes(
        [run()],
        [
          check('gate', { head_sha: 'e'.repeat(40) }),
          check('commits', { conclusion: 'failure' }),
          check('extra', { status: 'in_progress', conclusion: null }),
        ],
      ),
    );
    await delivery.verifyIdentity(config);
    const result = await delivery.requiredChecks(prView);
    expect(result.map((c) => [c.headSha === sha, c.conclusion])).toEqual([
      [false, 'success'],
      [true, 'failure'],
      [true, null],
    ]);
  });

  it('refuses truncated check or workflow listings', async () => {
    const truncated = checksRoutes([run()], [check('gate')]);
    truncated[`GET ${prefix}/commits/${sha}/check-runs`] = () => ({
      total_count: 3,
      check_runs: [check('gate')],
    });
    const a = adapter(truncated);
    await a.delivery.verifyIdentity(config);
    await expect(a.delivery.requiredChecks(prView)).rejects.toThrow(/truncated/);
    const b = adapter({
      ...checksRoutes([], []),
      'GET /repos/acme/widgets/actions/workflows/ci.yml/runs': () => ({
        total_count: 2,
        workflow_runs: [run()],
      }),
    });
    await b.delivery.verifyIdentity(config);
    await expect(b.delivery.requiredChecks(prView)).rejects.toThrow(/truncated/);
  });
});

describe('GitHubDelivery requiredChecks newest run', () => {
  const old = (name: string) => check(name, { check_suite_id: 1, check_suite: { id: 1 } });
  it('ignores the checks of older runs, green or red', async () => {
    const { delivery } = adapter(
      checksRoutes(
        [
          run({ run_number: 5, check_suite_id: 5 }),
          run({ run_number: 2, check_suite_id: 1 }),
          run({ run_number: 10 }),
        ],
        [old('gate'), check('gate'), check('commits')],
      ),
    );
    await delivery.verifyIdentity(config);
    const result = await delivery.requiredChecks(prView);
    expect(result.map((c) => c.name)).toEqual(['gate', 'commits']);
  });

  it('refuses a current run that is not successful once its checks pass', async () => {
    for (const over of [{ status: 'in_progress', conclusion: null }, { conclusion: 'failure' }]) {
      const { delivery } = adapter(
        checksRoutes([run({ run_number: 7, ...over })], [check('gate'), check('commits')]),
      );
      await delivery.verifyIdentity(config);
      await expect(delivery.requiredChecks(prView)).rejects.toThrow(
        'CI run 7 of the reviewed head is not successful',
      );
    }
  });
});

describe('GitHubDelivery postMergeGate', () => {
  const gateName = 'factory/merge-gate';
  const posted = (over: Record<string, unknown> = {}) =>
    check(gateName, { app: { id: 42, slug: 'factory-app' }, ...over });
  const listing = (runs: unknown[]) => ({
    [`GET ${prefix}/commits/${sha}/check-runs`]: () => ({
      total_count: runs.length,
      check_runs: runs,
    }),
  });

  it('posts a successful gate once and verifies the response', async () => {
    const { delivery, calls } = adapter({
      ...listing([]),
      'POST /repos/acme/widgets/check-runs': () => posted(),
    });
    await delivery.verifyIdentity(config);
    await delivery.postMergeGate(sha);
    const post = calls.find((c) => c.path === `${prefix}/check-runs`);
    expect(post?.body).toEqual({
      name: gateName,
      head_sha: sha,
      status: 'completed',
      conclusion: 'success',
    });
  });

  it('does not post again when an identical gate exists', async () => {
    const { delivery, calls } = adapter(listing([posted()]));
    await delivery.verifyIdentity(config);
    await delivery.postMergeGate(sha);
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/check-runs'))).toBe(false);
  });

  it('refuses conflicting, duplicate or unverifiable gates', async () => {
    for (const runs of [
      [posted({ conclusion: 'failure' })],
      [posted({ app: { id: 7, slug: 'x' } })],
      [posted(), posted()],
    ]) {
      const { delivery } = adapter(listing(runs));
      await delivery.verifyIdentity(config);
      await expect(delivery.postMergeGate(sha)).rejects.toThrow(/Conflicting/);
    }
    const bad = adapter({
      ...listing([]),
      'POST /repos/acme/widgets/check-runs': () => posted({ conclusion: 'neutral' }),
    });
    await bad.delivery.verifyIdentity(config);
    await expect(bad.delivery.postMergeGate(sha)).rejects.toThrow(/verify/);
    await expect(bad.delivery.postMergeGate('nope')).rejects.toThrow(/Invalid/);
  });
});

describe('GitHubDelivery merge and verification', () => {
  const closed = { ...pr, state: 'closed', merged: true, merge_commit_sha: merged };
  const botMerge = { ...closed, merged_by: { login: 'factory-app[bot]' } };

  it('requests a merge-commit merge conditional on the head SHA with the bearer token only in headers', async () => {
    const { delivery, calls } = adapter({
      [`GET ${prefix}/pulls/1`]: () => pr,
      [`PUT ${prefix}/pulls/1/merge`]: () => ({ merged: true }),
    });
    await delivery.verifyIdentity(config);
    await delivery.merge(1, sha);
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toEqual({ sha, merge_method: 'merge' });
    expect(put?.auth).toBe(`Bearer ${token}`);
    expect(JSON.stringify(calls.map((c) => [c.path, c.body]))).not.toContain(token);
  });

  it('refuses to merge a changed, closed or foreign pull request without a PUT', async () => {
    for (const changed of [
      { ...pr, head: { ...pr.head, sha: 'c'.repeat(40) } },
      { ...pr, state: 'closed' },
      { ...pr, base: { ...pr.base, ref: 'main' } },
      { ...pr, head: { ...pr.head, repo: { full_name: 'fork/widgets' } } },
    ]) {
      const { delivery, calls } = adapter({ [`GET ${prefix}/pulls/1`]: () => changed });
      await delivery.verifyIdentity(config);
      await expect(delivery.merge(1, sha)).rejects.toThrow(/no longer eligible/);
      expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    }
  });

  it('fails when GitHub does not confirm the merge or refuses it', async () => {
    const unconfirmed = adapter({
      [`GET ${prefix}/pulls/1`]: () => pr,
      [`PUT ${prefix}/pulls/1/merge`]: () => ({ merged: false }),
    });
    await unconfirmed.delivery.verifyIdentity(config);
    await expect(unconfirmed.delivery.merge(1, sha)).rejects.toThrow(/did not confirm/);
    const refused = adapter({
      [`GET ${prefix}/pulls/1`]: () => pr,
      [`PUT ${prefix}/pulls/1/merge`]: () => new Response('{}', { status: 409 }),
    });
    await refused.delivery.verifyIdentity(config);
    await expect(refused.delivery.merge(1, sha)).rejects.toThrow(/HTTP 409/);
  });

  it('verifies a bot merge reachable from develop', async () => {
    const compare = (status: string, base: string) => ({
      [`GET ${prefix}/pulls/1`]: () => botMerge,
      [`GET ${prefix}/compare/${merged}...develop`]: () => ({
        status,
        merge_base_commit: { sha: base },
      }),
    });
    const view = { ...prView, state: 'closed' as const, merged: true, mergeSha: merged };
    const ok = adapter(compare('ahead', merged));
    await ok.delivery.verifyIdentity(config);
    expect(await ok.delivery.verifyMerge(view)).toBe(true);
    const diverged = adapter(compare('diverged', merged));
    await diverged.delivery.verifyIdentity(config);
    expect(await diverged.delivery.verifyMerge(view)).toBe(false);
    const elsewhere = adapter(compare('ahead', 'd'.repeat(40)));
    await elsewhere.delivery.verifyIdentity(config);
    expect(await elsewhere.delivery.verifyMerge(view)).toBe(false);
  });

  it('rejects verification of a merge by another actor, SHA or head', async () => {
    const view = { ...prView, state: 'closed' as const, merged: true, mergeSha: merged };
    for (const remote of [
      { ...botMerge, merged_by: { login: 'human' } },
      { ...botMerge, merge_commit_sha: 'd'.repeat(40) },
      { ...botMerge, head: { ...pr.head, sha: 'd'.repeat(40) } },
      { ...pr },
    ]) {
      const { delivery, calls } = adapter({ [`GET ${prefix}/pulls/1`]: () => remote });
      await delivery.verifyIdentity(config);
      expect(await delivery.verifyMerge(view)).toBe(false);
      expect(calls.some((c) => c.path.includes('/compare/'))).toBe(false);
    }
  });
});

describe('GitHubDelivery refs and pull requests', () => {
  it('maps a missing branch to null and rejects a mismatched ref identity', async () => {
    const missing = adapter({});
    expect(await missing.delivery.branchHead(branch)).toBeNull();
    const wrong = adapter({
      [`GET ${prefix}/git/ref/heads/`]: () => ({
        ref: 'refs/heads/other',
        object: { sha },
      }),
    });
    await expect(wrong.delivery.branchHead(branch)).rejects.toThrow(/identity/);
    const ok = adapter({
      [`GET ${prefix}/git/ref/heads/`]: () => ({
        ref: `refs/heads/${branch}`,
        object: { sha },
      }),
    });
    expect(await ok.delivery.branchHead(branch)).toBe(sha);
  });

  it('creates the pull request against develop and refuses invalid refs', async () => {
    const { delivery, calls } = adapter({
      'POST /repos/acme/widgets/pulls': () => pr,
      'GET /repos/acme/widgets/pulls?': () => [pr],
    });
    await delivery.verifyIdentity(config);
    expect(await delivery.createPullRequest(branch, 'Closes #10')).toEqual(prView);
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'))?.body).toEqual({
      head: branch,
      base: 'develop',
      title: '001-fixture',
      body: 'Closes #10',
    });
    await expect(delivery.createPullRequest('main', 'x')).rejects.toThrow(/Invalid/);
    expect(await delivery.findPullRequests(branch)).toEqual([prView]);
  });

  it('refuses a token that is not an App of the configured id', async () => {
    const { delivery } = adapter({
      'GET /apps/factory-app': () => ({ id: 1, slug: 'factory-app' }),
    });
    await expect(delivery.verifyIdentity(config)).rejects.toThrow(/different App/);
    expect(() => new GitHubDelivery('/x', config, undefined)).toThrow(/GITHUB_APP_TOKEN/);
  });
});

describe('GitHubDelivery closeIssue', () => {
  it('closes an open issue as completed and verifies it', async () => {
    const { delivery, calls } = adapter({
      [`GET ${prefix}/issues/5`]: () => ({ state: 'open' }),
      [`PATCH ${prefix}/issues/5`]: () => ({ state: 'closed' }),
    });
    await delivery.verifyIdentity(config);
    expect(await delivery.closeIssue(5)).toBe(true);
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      state: 'closed',
      state_reason: 'completed',
    });
  });

  it('leaves an already closed issue untouched', async () => {
    const { delivery, calls } = adapter({
      [`GET ${prefix}/issues/5`]: () => ({ state: 'closed' }),
    });
    await delivery.verifyIdentity(config);
    expect(await delivery.closeIssue(5)).toBe(true);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('reports false when the issue stays open', async () => {
    const { delivery } = adapter({
      [`GET ${prefix}/issues/5`]: () => ({ state: 'open' }),
      [`PATCH ${prefix}/issues/5`]: () => ({ state: 'open' }),
    });
    await delivery.verifyIdentity(config);
    expect(await delivery.closeIssue(5)).toBe(false);
  });
});

describe('GitHubDelivery closeIssue refusals', () => {
  it('refuses a pull request number and rejects when the PATCH throws', async () => {
    const pull = adapter({
      [`GET ${prefix}/issues/5`]: () => ({ state: 'open', pull_request: {} }),
    });
    await pull.delivery.verifyIdentity(config);
    expect(await pull.delivery.closeIssue(5)).toBe(false);
    expect(pull.calls.some((c) => c.method === 'PATCH')).toBe(false);
    const failing = adapter({
      [`GET ${prefix}/issues/5`]: () => ({ state: 'open' }),
      [`PATCH ${prefix}/issues/5`]: () => {
        throw new Error('refused');
      },
    });
    await failing.delivery.verifyIdentity(config);
    await expect(failing.delivery.closeIssue(5)).rejects.toThrow();
  });
});
