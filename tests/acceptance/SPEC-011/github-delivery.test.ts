import { describe, expect, it, vi } from 'vitest';
import type { DeliveryTransport, PullRequest } from '../../../src/github/index.ts';
import { mergeSpec, publishSpec } from '../../../src/github/index.ts';

const headSha = 'a'.repeat(40);
const mergeSha = 'b'.repeat(40);
const otherSha = 'c'.repeat(40);
const branch = 'spec/011-github-app-delivery';
const repository = 'factory-owner/factory-repo';

function target(overrides: Partial<Parameters<typeof publishSpec>[0]> = {}) {
  return {
    owner: 'factory-owner',
    repo: 'factory-repo',
    appId: 1234,
    branch,
    sha: headSha,
    issue: 14,
    armed: true,
    ...overrides,
  };
}

function pullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 42,
    headRepository: repository,
    baseRepository: repository,
    headRef: branch,
    baseRef: 'develop',
    headSha,
    body: 'Implementation delivery\n\nCloses #14',
    state: 'open',
    merged: false,
    mergeSha: null,
    ...overrides,
  };
}

function transport(
  options: {
    prs?: PullRequest[];
    checks?: Array<{ trusted: boolean; headSha: string; name: string; conclusion: string | null }>;
    verifyIdentity?: () => Promise<void>;
    branchHead?: string | null;
    mergeSucceeds?: boolean;
  } = {},
) {
  let prs = [...(options.prs ?? [])];
  let remoteHead = options.branchHead === undefined ? headSha : options.branchHead;
  const calls: DeliveryTransport = {
    verifyIdentity: vi.fn(options.verifyIdentity ?? (async () => undefined)),
    branchHead: vi.fn(async () => remoteHead),
    push: vi.fn(async (_branch, sha) => {
      remoteHead = sha;
    }),
    findPullRequests: vi.fn(async () => prs),
    createPullRequest: vi.fn(async (_branch, body) => {
      const created = pullRequest({ body });
      prs = [...prs, created];
      return created;
    }),
    pullRequest: vi.fn(
      async (number) => prs.find((pr) => pr.number === number) ?? pullRequest({ number }),
    ),
    requiredChecks: vi.fn(
      async () =>
        options.checks ?? [
          { trusted: true, headSha, name: 'gate', conclusion: 'success' },
          { trusted: true, headSha, name: 'commits', conclusion: 'success' },
        ],
    ),
    postMergeGate: vi.fn(async () => undefined),
    merge: vi.fn(async (number, sha) => {
      if (options.mergeSucceeds === false) return;
      prs = prs.map((pr) =>
        pr.number === number
          ? { ...pr, state: 'closed', merged: true, mergeSha, headSha: sha }
          : pr,
      );
    }),
    verifyMerge: vi.fn(async (pr) =>
      prs.some(
        (remote) => remote.number === pr.number && remote.merged && remote.mergeSha === mergeSha,
      ),
    ),
  };
  return {
    calls,
    get prs() {
      return prs;
    },
  };
}

describe('SPEC-011 GitHub delivery policy', () => {
  it('publishes without force and reuses the one develop pull request on retry', async () => {
    const remote = transport({ branchHead: null });
    const first = await publishSpec(target(), remote.calls);
    const second = await publishSpec(target(), remote.calls);

    expect(first.number).toBe(second.number);
    expect(remote.calls.push).toHaveBeenCalledTimes(1);
    expect(remote.calls.push).toHaveBeenCalledWith(branch, headSha);
    expect(remote.calls.createPullRequest).toHaveBeenCalledTimes(1);
    expect(remote.calls.createPullRequest).toHaveBeenCalledWith(
      branch,
      expect.stringContaining('Closes #14'),
    );
    expect(remote.prs).toHaveLength(1);
    expect(remote.calls.verifyIdentity).toHaveBeenCalled();
  });

  it.each([
    [
      'pending gate',
      [
        { trusted: true, headSha, name: 'gate', conclusion: null },
        { trusted: true, headSha, name: 'commits', conclusion: 'success' },
      ],
    ],
    ['missing commits check', [{ trusted: true, headSha, name: 'gate', conclusion: 'success' }]],
    [
      'failed commits check',
      [
        { trusted: true, headSha, name: 'gate', conclusion: 'success' },
        { trusted: true, headSha, name: 'commits', conclusion: 'failure' },
      ],
    ],
    [
      'untrusted check',
      [
        { trusted: false, headSha, name: 'gate', conclusion: 'success' },
        { trusted: true, headSha, name: 'commits', conclusion: 'success' },
      ],
    ],
  ] as const)('refuses merge with %s evidence', async (_description, checks) => {
    const remote = transport({ prs: [pullRequest()], checks: [...checks] });
    await expect(
      mergeSpec(
        {
          ...target(),
          pr: 42,
          evidence: { headSha, validated: true, approved: true, fullGate: true },
        },
        remote.calls,
      ),
    ).rejects.toThrow();
    expect(remote.calls.postMergeGate).not.toHaveBeenCalled();
    expect(remote.calls.merge).not.toHaveBeenCalled();
  });

  it.each([
    ['missing validation', { validated: false, approved: true, fullGate: true }],
    ['missing approval', { validated: true, approved: false, fullGate: true }],
    ['missing full gate', { validated: true, approved: true, fullGate: false }],
  ] as const)('refuses merge with %s', async (_description, evidence) => {
    const remote = transport({ prs: [pullRequest()] });
    await expect(
      mergeSpec({ ...target(), pr: 42, evidence: { headSha, ...evidence } }, remote.calls),
    ).rejects.toThrow();
    expect(remote.calls.postMergeGate).not.toHaveBeenCalled();
    expect(remote.calls.merge).not.toHaveBeenCalled();
  });

  it('posts the SHA gate, requests a SHA conditional protected merge, and verifies the remote merge', async () => {
    const remote = transport({ prs: [pullRequest()] });
    const result = await mergeSpec(
      {
        ...target(),
        pr: 42,
        evidence: { headSha, validated: true, approved: true, fullGate: true },
      },
      remote.calls,
    );

    expect(remote.calls.postMergeGate).toHaveBeenCalledWith(headSha);
    expect(remote.calls.merge).toHaveBeenCalledWith(42, headSha);
    expect(remote.calls.verifyMerge).toHaveBeenCalled();
    expect(result).toEqual({ pr: 42, sha: headSha, mergeSha });
    expect(remote.prs[0]).toMatchObject({ state: 'closed', merged: true, mergeSha });
  });

  it('refuses a changed head and conflicting branch without merging', async () => {
    const changed = transport({ prs: [pullRequest({ headSha: otherSha })] });
    await expect(
      mergeSpec(
        {
          ...target(),
          pr: 42,
          evidence: { headSha, validated: true, approved: true, fullGate: true },
        },
        changed.calls,
      ),
    ).rejects.toThrow();
    expect(changed.calls.merge).not.toHaveBeenCalled();

    const conflict = transport({ prs: [pullRequest()], branchHead: otherSha });
    await expect(
      mergeSpec(
        {
          ...target(),
          pr: 42,
          evidence: { headSha, validated: true, approved: true, fullGate: true },
        },
        conflict.calls,
      ),
    ).rejects.toThrow();
    expect(conflict.calls.merge).not.toHaveBeenCalled();
  });

  it('refuses ambiguous publication matches and reconciles a verified merge on retry', async () => {
    const ambiguous = transport({ prs: [pullRequest(), pullRequest({ number: 43 })] });
    await expect(publishSpec(target(), ambiguous.calls)).rejects.toThrow();
    expect(ambiguous.calls.createPullRequest).not.toHaveBeenCalled();

    const remote = transport({ prs: [pullRequest()] });
    const input = {
      ...target(),
      pr: 42,
      evidence: { headSha, validated: true, approved: true, fullGate: true },
    };
    const initial = await mergeSpec(input, remote.calls);
    const retry = await mergeSpec(input, remote.calls);
    expect(retry).toEqual(initial);
    expect(remote.calls.merge).toHaveBeenCalledTimes(1);
  });

  it('refuses disarmed, wrong-target and main-branch writes before mutation', async () => {
    const disarmed = transport();
    await expect(publishSpec(target({ armed: false }), disarmed.calls)).rejects.toThrow();
    expect(disarmed.calls.push).not.toHaveBeenCalled();
    expect(disarmed.calls.createPullRequest).not.toHaveBeenCalled();

    const wrongTarget = transport({
      verifyIdentity: () => {
        throw new Error('identity mismatch');
      },
    });
    await expect(publishSpec(target(), wrongTarget.calls)).rejects.toThrow();
    expect(wrongTarget.calls.push).not.toHaveBeenCalled();
    expect(wrongTarget.calls.createPullRequest).not.toHaveBeenCalled();

    const main = transport();
    await expect(publishSpec(target({ branch: 'main' }), main.calls)).rejects.toThrow();
    expect(main.calls.push).not.toHaveBeenCalled();
    expect(main.calls.createPullRequest).not.toHaveBeenCalled();

    const unauthorizedMerge = transport({ prs: [pullRequest()] });
    await expect(
      mergeSpec(
        {
          ...target({ armed: false }),
          pr: 42,
          evidence: { headSha, validated: true, approved: true, fullGate: true },
        },
        unauthorizedMerge.calls,
      ),
    ).rejects.toThrow();
    expect(unauthorizedMerge.calls.postMergeGate).not.toHaveBeenCalled();
    expect(unauthorizedMerge.calls.merge).not.toHaveBeenCalled();
  });
});
