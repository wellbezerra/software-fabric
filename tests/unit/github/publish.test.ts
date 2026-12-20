import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  type DeliveryTarget,
  type DeliveryTransport,
  type PullRequest,
  publishSpec,
} from '../../../src/github/policy.ts';

const previousSha = 'a'.repeat(40);
const otherSha = 'c'.repeat(40);
const target: DeliveryTarget = {
  owner: 'owner',
  repo: 'repo',
  appId: 1,
  branch: 'spec/001-fixture',
  sha: 'b'.repeat(40),
  issue: 7,
  armed: true,
};
const previousPr: PullRequest = {
  number: 42,
  headRepository: 'owner/repo',
  baseRepository: 'owner/repo',
  headRef: target.branch,
  baseRef: 'develop',
  headSha: previousSha,
  body: 'Closes #7',
  state: 'open',
  merged: false,
  mergeSha: null,
};

function existingDelivery() {
  return {
    verifyIdentity: vi.fn<DeliveryTransport['verifyIdentity']>().mockResolvedValue(undefined),
    branchHead: vi
      .fn<DeliveryTransport['branchHead']>()
      .mockResolvedValueOnce(previousSha)
      .mockResolvedValue(target.sha),
    push: vi.fn<DeliveryTransport['push']>().mockResolvedValue(undefined),
    findPullRequests: vi
      .fn<DeliveryTransport['findPullRequests']>()
      .mockResolvedValue([previousPr]),
    createPullRequest: vi.fn<DeliveryTransport['createPullRequest']>(),
    pullRequest: vi.fn<DeliveryTransport['pullRequest']>().mockResolvedValue(previousPr),
    requiredChecks: vi.fn<DeliveryTransport['requiredChecks']>(),
    postMergeGate: vi.fn<DeliveryTransport['postMergeGate']>(),
    merge: vi.fn<DeliveryTransport['merge']>(),
    verifyMerge: vi.fn<DeliveryTransport['verifyMerge']>(),
  } satisfies DeliveryTransport;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('reuses the existing pull request once its head catches up with the pushed branch', async () => {
  const transport = existingDelivery();
  const updatedPr = { ...previousPr, headSha: target.sha };
  transport.pullRequest.mockResolvedValueOnce(previousPr).mockResolvedValueOnce(updatedPr);

  const publication = expect(publishSpec(target, transport)).resolves.toEqual(updatedPr);
  await vi.runAllTimersAsync();
  await publication;
  expect(transport.push).toHaveBeenCalledExactlyOnceWith(target.branch, target.sha);
  expect(transport.pullRequest.mock.calls).toEqual([[42], [42]]);
  expect(transport.createPullRequest).not.toHaveBeenCalled();
});

test('limits retries for a stale pull request head to 250, 500 and 1000 ms', async () => {
  const transport = existingDelivery();
  const publication = expect(publishSpec(target, transport)).rejects.toThrow(/head/i);

  await vi.advanceTimersByTimeAsync(0);
  expect(transport.pullRequest).toHaveBeenCalledTimes(1);
  for (const [index, delay] of [250, 500, 1000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(transport.pullRequest).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.pullRequest).toHaveBeenCalledTimes(index + 2);
  }
  await publication;
  expect(vi.getTimerCount()).toBe(0);
  expect(transport.push).toHaveBeenCalledTimes(1);
});

test.each([
  ['a different number', { number: 43 }],
  ['a different repository', { headRepository: 'other/repo' }],
  ['a different base', { baseRef: 'main' }],
  ['a different branch', { headRef: 'spec/002-other' }],
  ['a different closing issue', { body: 'Closes #8' }],
  ['a closed pull request', { state: 'closed' }],
  ['a merged pull request', { merged: true }],
  ['an unrelated commit', { headSha: otherSha }],
] satisfies [string, Partial<PullRequest>][])(
  'refuses %s without retrying',
  async (_label, changes) => {
    const transport = existingDelivery();
    transport.pullRequest.mockResolvedValue({ ...previousPr, ...changes });

    const publication = expect(publishSpec(target, transport)).rejects.toThrow();
    await vi.runAllTimersAsync();
    await publication;
    expect(transport.pullRequest).toHaveBeenCalledTimes(1);
  },
);

test('refuses a stale pull request head when no push was needed', async () => {
  const transport = existingDelivery();
  transport.branchHead.mockReset().mockResolvedValue(target.sha);

  const publication = expect(publishSpec(target, transport)).rejects.toThrow(/head/i);
  await vi.runAllTimersAsync();
  await publication;
  expect(transport.push).not.toHaveBeenCalled();
  expect(transport.pullRequest).toHaveBeenCalledTimes(1);
});

test('stops when the branch moves during a pull request retry', async () => {
  const transport = existingDelivery();
  transport.branchHead.mockResolvedValueOnce(target.sha).mockResolvedValue(otherSha);

  const publication = expect(publishSpec(target, transport)).rejects.toThrow(/head|branch/i);
  await vi.runAllTimersAsync();
  await publication;
  expect(transport.push).toHaveBeenCalledTimes(1);
  expect(transport.pullRequest).toHaveBeenCalledTimes(1);
});

test('checks the remote branch again after the pull request catches up', async () => {
  const transport = existingDelivery();
  // Remote branch reads, in order: before the push, right after the push,
  // while the pull request is still stale, and the final re-check after it catches up.
  transport.branchHead
    .mockReset()
    .mockResolvedValueOnce(previousSha)
    .mockResolvedValueOnce(target.sha)
    .mockResolvedValueOnce(target.sha)
    .mockResolvedValue(otherSha);
  transport.pullRequest.mockResolvedValueOnce(previousPr).mockResolvedValueOnce({
    ...previousPr,
    headSha: target.sha,
  });

  const publication = expect(publishSpec(target, transport)).rejects.toThrow(
    /branch head changed/i,
  );
  await vi.runAllTimersAsync();
  await publication;
  expect(transport.pullRequest).toHaveBeenCalledTimes(2);
  expect(transport.push).toHaveBeenCalledTimes(1);
});
