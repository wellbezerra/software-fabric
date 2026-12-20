import { expect, test, vi } from 'vitest';
import {
  type DeliveryTransport,
  type MergeTarget,
  mergeSpec,
  type PullRequest,
  publishSpec,
} from '../../../src/github/index.ts';

const input: MergeTarget = {
  owner: 'example',
  repo: 'factory',
  appId: 42,
  armed: true,
  branch: 'spec/001-fixture',
  sha: 'a'.repeat(40),
  issue: 10,
  pr: 1,
  evidence: { headSha: 'a'.repeat(40), validated: true, approved: true, fullGate: true },
};
const initial: PullRequest = {
  number: 1,
  headRepository: 'example/factory',
  baseRepository: 'example/factory',
  headRef: input.branch,
  baseRef: 'develop',
  headSha: input.sha,
  body: 'Closes #10',
  state: 'open',
  merged: false,
  mergeSha: null,
};

function remote(published: boolean) {
  let head = published ? input.sha : null;
  let pr = published ? initial : undefined;
  return {
    verifyIdentity: vi.fn(async () => {}),
    branchHead: vi.fn(async () => head),
    push: vi.fn(async (_branch: string, sha: string) => {
      head = sha;
    }),
    findPullRequests: vi.fn(async () => (pr?.state === 'open' ? [pr] : [])),
    createPullRequest: vi.fn(async (_branch: string, body: string, _title: string) => {
      pr = { ...initial, body };
      return pr;
    }),
    pullRequest: vi.fn(async () => {
      if (!pr) throw new Error('missing pull request');
      return pr;
    }),
    requiredChecks: vi.fn(async () =>
      ['gate', 'commits'].map((name) => ({
        name,
        trusted: true,
        headSha: input.sha,
        conclusion: 'success',
      })),
    ),
    postMergeGate: vi.fn(async (_sha: string) => {}),
    merge: vi.fn(async (_pr: number, _sha: string) => {
      pr = { ...initial, state: 'closed', merged: true, mergeSha: 'b'.repeat(40) };
    }),
    verifyMerge: vi.fn(async () => true),
  } satisfies DeliveryTransport;
}

test('reuses the same pull request and pushed ref on a second publication', async () => {
  const adapter = remote(false);
  const titled = { ...input, title: 'SPEC-001: Fixture' };
  await expect(publishSpec(titled, adapter)).resolves.toEqual(initial);
  await expect(publishSpec(titled, adapter)).resolves.toEqual(initial);
  expect(adapter.push).toHaveBeenCalledExactlyOnceWith(input.branch, input.sha);
  expect(adapter.createPullRequest).toHaveBeenCalledExactlyOnceWith(
    input.branch,
    'Closes #10',
    'SPEC-001: Fixture',
  );
});

test('requires trusted checks on the approved head before posting the merge gate', async () => {
  const adapter = remote(true);
  adapter.requiredChecks.mockResolvedValueOnce([
    { name: 'gate', trusted: true, headSha: input.sha, conclusion: 'success' },
    { name: 'commits', trusted: false, headSha: input.sha, conclusion: 'success' },
  ]);
  await expect(mergeSpec(input, adapter)).rejects.toThrow(/commits/);
  expect(adapter.postMergeGate).not.toHaveBeenCalled();
  expect(adapter.merge).not.toHaveBeenCalled();
});

test('verifies the merged commit without repeating mutations after interrupted recording', async () => {
  const adapter = remote(true);
  const result = { pr: 1, sha: input.sha, mergeSha: 'b'.repeat(40) };
  await expect(mergeSpec(input, adapter)).resolves.toEqual(result);
  await expect(mergeSpec(input, adapter)).resolves.toEqual(result);
  expect(adapter.postMergeGate).toHaveBeenCalledExactlyOnceWith(input.sha);
  expect(adapter.merge).toHaveBeenCalledExactlyOnceWith(input.pr, input.sha);
  expect(adapter.verifyMerge).toHaveBeenCalledTimes(2);
});

test('rejects a changed head during gate reads and a disarmed factory', async () => {
  const adapter = remote(true);
  adapter.pullRequest.mockResolvedValueOnce(initial).mockResolvedValueOnce({
    ...initial,
    headSha: 'c'.repeat(40),
  });
  await expect(mergeSpec(input, adapter)).rejects.toThrow(/head/);
  expect(adapter.postMergeGate).not.toHaveBeenCalled();
  const disarmed = remote(true);
  await expect(publishSpec({ ...input, armed: false }, disarmed)).rejects.toThrow(/disarmed/);
  expect(disarmed.verifyIdentity).not.toHaveBeenCalled();
});
