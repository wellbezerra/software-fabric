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
