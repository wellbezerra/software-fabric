import { expect, test } from 'vitest';
import { GitHubReleaseAdapter } from '../../../src/release/command.ts';

test('production adapter reads Development links and tags through the App transport', async () => {
  const seen: string[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    seen.push(`${init?.method} ${target}`);
    let body: unknown = {};
    if (target.endsWith('/graphql'))
      body = String(init?.body).includes('viewer {')
        ? { data: { viewer: { login: 'factory[bot]' } } }
        : {
            data: {
              repository: {
                pullRequest: {
                  closingIssuesReferences: {
                    nodes: [
                      { number: 4, repository: { nameWithOwner: 'owner/repo' } },
                      { number: 5, repository: { nameWithOwner: 'other/repo' } },
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              },
            },
          };
    else if (target.endsWith('/apps/factory')) body = { id: 123, slug: 'factory' };
    else if (target.includes('/installation/repositories'))
      body = { repositories: [{ full_name: 'owner/repo' }] };
    else if (target.includes('/git/ref/tags/v1.0.0')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const adapter = new GitHubReleaseAdapter(
    { owner: 'owner', repo: 'repo', appId: 123 },
    'token',
    fetcher,
  );
  await adapter.verifyIdentity();
  expect(await adapter.developmentIssues(9)).toEqual([4]);
  expect(await adapter.tag('v1.0.0')).toBeNull();
  await adapter.createTag('v1.0.0', 'a'.repeat(40));
  expect(seen).toContain('POST https://api.github.com/repos/owner/repo/git/refs');
});

const token = 'release-launcher-value-7';
interface Seen {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

function remotePull(number: number, overrides: Record<string, unknown> = {}) {
  return {
    number,
    node_id: `node-${number}`,
    title: 'Release',
    body: null,
    state: 'closed',
    merged: true,
    merge_commit_sha: 'f'.repeat(40),
    merged_by: { login: 'boss' },
    head: { ref: 'develop', sha: 'a'.repeat(40), repo: { full_name: 'owner/repo' } },
    base: { ref: 'main', repo: { full_name: 'owner/repo' } },
    assignees: [{ login: 'boss' }],
    labels: [{ name: 'release' }],
    milestone: { number: 3 },
    ...overrides,
  };
}

/** An adapter whose fetcher answers `route(method, url)`; identity calls are answered here. */
async function adapterWith(route: (method: string, url: string) => Response | unknown) {
  const seen: Seen[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    const method = String(init?.method);
    const headers = init?.headers as Record<string, string>;
    const identity =
      target.endsWith('/graphql') && String(init?.body).includes('viewer {')
        ? { data: { viewer: { login: 'factory[bot]' } } }
        : target.endsWith('/apps/factory')
          ? { id: 123, slug: 'factory' }
          : target.includes('/installation/repositories')
            ? { repositories: [{ full_name: 'owner/repo' }] }
            : undefined;
    if (identity) return new Response(JSON.stringify(identity), { status: 200 });
    seen.push({
      method,
      url: target,
      auth: headers.authorization ?? null,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const answer = route(method, target);
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
  }) as typeof fetch;
  const adapter = new GitHubReleaseAdapter(
    { owner: 'owner', repo: 'repo', appId: 123 },
    token,
    fetcher,
  );
  await adapter.verifyIdentity();
  return { adapter, seen };
}

const base = 'https://api.github.com/repos/owner/repo';
const refused = (status: number) => () => new Response('{}', { status });

async function refusal(call: Promise<unknown>, status: number) {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e as Error,
  );
  expect(error?.message).toContain(`HTTP ${status}`);
  expect(error?.message).not.toContain(token);
}

test('releasePulls lists develop pulls, reads each one and maps the fields', async () => {
  const { adapter, seen } = await adapterWith((_m, url) =>
    url.includes('/pulls?') ? [{ number: 7 }] : remotePull(7, { body: null, merged: undefined }),
  );
  const pulls = await adapter.releasePulls();
  expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual([
    `GET ${base}/pulls?state=all&head=owner%3Adevelop&per_page=100&page=1`,
    `GET ${base}/pulls/7`,
  ]);
  expect(seen.every(({ auth, body }) => auth === `Bearer ${token}` && body === undefined)).toBe(
    true,
  );
  expect(pulls).toEqual([
    {
      number: 7,
      id: 'node-7',
      title: 'Release',
      body: '',
      head: 'develop',
      base: 'main',
      headSha: 'a'.repeat(40),
      headRepository: 'owner/repo',
      baseRepository: 'owner/repo',
      assignees: ['boss'],
      labels: ['release'],
      milestone: 3,
      state: 'closed',
      merged: false,
      mergeSha: 'f'.repeat(40),
      mergedBy: 'boss',
    },
  ]);
});

test('releasePulls maps missing repositories, milestone and merger to safe values', async () => {
  const { adapter } = await adapterWith((_m, url) =>
    url.includes('/pulls?')
      ? [{ number: 8 }]
      : remotePull(8, {
          head: { ref: 'develop', sha: 'a'.repeat(40), repo: null },
          base: { ref: 'main', repo: null },
          milestone: null,
          merged_by: null,
          merge_commit_sha: null,
        }),
  );
  expect(await adapter.releasePulls()).toMatchObject([
    { headRepository: '', baseRepository: '', milestone: null, mergedBy: null, mergeSha: null },
  ]);
});

test('releasePulls refuses a failed list or read without leaking the token', async () => {
  await refusal((await adapterWith(refused(502))).adapter.releasePulls(), 502);
  const { adapter } = await adapterWith((_m, url) =>
    url.includes('/pulls?') ? [{ number: 7 }] : new Response('{}', { status: 404 }),
  );
  await refusal(adapter.releasePulls(), 404);
});

test('createPull posts develop into main and maps the answer', async () => {
  const { adapter, seen } = await adapterWith(() => remotePull(50, { state: 'open' }));
  const pull = await adapter.createPull('Release v0.2.0', 'Body');
  expect(seen).toEqual([
    {
      method: 'POST',
      url: `${base}/pulls`,
      auth: `Bearer ${token}`,
      body: { head: 'develop', base: 'main', title: 'Release v0.2.0', body: 'Body' },
    },
  ]);
  expect(pull).toMatchObject({ number: 50, id: 'node-50', state: 'open', head: 'develop' });
  await refusal((await adapterWith(refused(422))).adapter.createPull('t', 'b'), 422);
});

test('setPullText patches title and body of the numbered pull', async () => {
  const { adapter, seen } = await adapterWith(() => ({}));
  await adapter.setPullText(50, { title: 'T', body: 'B' });
  expect(seen).toEqual([
    {
      method: 'PATCH',
      url: `${base}/pulls/50`,
      auth: `Bearer ${token}`,
      body: { title: 'T', body: 'B' },
    },
  ]);
  await refusal(
    (await adapterWith(refused(403))).adapter.setPullText(50, { title: 'T', body: 'B' }),
    403,
  );
});

test('reviews maps login, state and commit and drops reviews of deleted users', async () => {
  const { adapter, seen } = await adapterWith(() => [
    { user: { login: 'boss' }, state: 'APPROVED', commit_id: 'a'.repeat(40) },
    { user: null, state: 'APPROVED', commit_id: 'b'.repeat(40) },
  ]);
  expect(await adapter.reviews(50)).toEqual([
    { login: 'boss', state: 'APPROVED', commit: 'a'.repeat(40) },
  ]);
  expect(seen).toMatchObject([
    {
      method: 'GET',
      url: `${base}/pulls/50/reviews?per_page=100&page=1`,
      auth: `Bearer ${token}`,
    },
  ]);
  await refusal((await adapterWith(refused(500))).adapter.reviews(50), 500);
});

test('issuesLabeled encodes the label and excludes pull requests', async () => {
  const { adapter, seen } = await adapterWith(() => [
    { number: 11 },
    { number: 12, pull_request: {} },
    { number: 13 },
  ]);
  expect(await adapter.issuesLabeled('v0.2.0 rc')).toEqual([11, 13]);
  expect(seen).toMatchObject([
    {
      method: 'GET',
      url: `${base}/issues?state=all&labels=v0.2.0%20rc&per_page=100&page=1`,
      auth: `Bearer ${token}`,
    },
  ]);
  await refusal((await adapterWith(refused(401))).adapter.issuesLabeled('x'), 401);
});

test('addLabel posts one label to the issue', async () => {
  const { adapter, seen } = await adapterWith(() => [{ name: 'v0.2.0' }]);
  await adapter.addLabel(12, 'v0.2.0');
  expect(seen).toEqual([
    {
      method: 'POST',
      url: `${base}/issues/12/labels`,
      auth: `Bearer ${token}`,
      body: { labels: ['v0.2.0'] },
    },
  ]);
  await refusal((await adapterWith(refused(404))).adapter.addLabel(12, 'v0.2.0'), 404);
});

test('milestones lists all states and returns title and number', async () => {
  const { adapter, seen } = await adapterWith(() => [{ number: 3, title: 'M2 - Delivery' }]);
  expect(await adapter.milestones()).toEqual([{ number: 3, title: 'M2 - Delivery' }]);
  expect(seen).toMatchObject([
    {
      method: 'GET',
      url: `${base}/milestones?state=all&per_page=100&page=1`,
      auth: `Bearer ${token}`,
    },
  ]);
  await refusal((await adapterWith(refused(500))).adapter.milestones(), 500);
});
