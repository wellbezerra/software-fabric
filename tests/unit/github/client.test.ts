import { expect, test, vi } from 'vitest';
import { GitHubClient } from '../../../src/github/index.ts';

const config = { owner: 'example', repo: 'factory', appId: 42 };
const credential = 'test-fixture';

test('verifies the bot App ID and that the installation includes the repository', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: { viewer: { login: 'example-app[bot]' } } }))
    .mockResolvedValueOnce(Response.json({ id: 42, slug: 'example-app' }))
    .mockResolvedValueOnce(Response.json({ repositories: [{ full_name: 'Example/Factory' }] }))
    .mockResolvedValueOnce(Response.json({ number: 1 }));
  const client = new GitHubClient(config, credential, send);
  await expect(client.request('POST', '/issues', { title: 'Fixture' })).rejects.toThrow(/identity/);
  expect(send).not.toHaveBeenCalled();
  await client.verifyIdentity();
  await expect(client.request('POST', '/issues', { title: 'Fixture' })).resolves.toEqual({
    number: 1,
  });
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/graphql',
    'https://api.github.com/apps/example-app',
    'https://api.github.com/installation/repositories?per_page=100&page=1',
    'https://api.github.com/repos/example/factory/issues',
  ]);
  expect(send.mock.calls[0]?.[1]).toMatchObject({
    redirect: 'error',
    headers: { authorization: `Bearer ${credential}` },
  });
  await expect(client.request('GET', '/../../other')).rejects.toThrow(/escaped/);
});

test('refuses a different App and suppresses remote diagnostics', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: { viewer: { login: 'example-app[bot]' } } }))
    .mockResolvedValueOnce(Response.json({ id: 43, slug: 'example-app' }))
    .mockResolvedValueOnce(new Response(credential, { status: 403 }));
  const client = new GitHubClient(config, credential, send);
  await expect(client.verifyIdentity()).rejects.toThrow(/different App/);
  await expect(client.verifyIdentity()).rejects.toThrow(/^GitHub request refused \(HTTP 403\)$/);
});
