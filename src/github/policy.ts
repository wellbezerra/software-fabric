export interface GitHubConfig {
  owner: string;
  repo: string;
  appId: number;
}

export interface DeliveryTarget extends GitHubConfig {
  branch: string;
  sha: string;
  issue: number;
  armed: boolean;
}

export interface PullRequest {
  number: number;
  headRepository: string;
  baseRepository: string;
  headRef: string;
  baseRef: string;
  headSha: string;
  body: string | null;
  state: 'open' | 'closed';
  merged: boolean;
  mergeSha: string | null;
}

export interface RequiredCheck {
  name: string;
  headSha: string;
  trusted: boolean;
  conclusion: string | null;
}

export interface DeliveryTransport {
  verifyIdentity(config: GitHubConfig): Promise<void>;
  branchHead(branch: string): Promise<string | null>;
  push(branch: string, sha: string): Promise<void>;
  findPullRequests(branch: string): Promise<PullRequest[]>;
  createPullRequest(branch: string, body: string): Promise<PullRequest>;
  pullRequest(number: number): Promise<PullRequest>;
  requiredChecks(pr: PullRequest): Promise<RequiredCheck[]>;
  postMergeGate(sha: string): Promise<void>;
  merge(number: number, sha: string): Promise<void>;
  verifyMerge(pr: PullRequest): Promise<boolean>;
  /** Closes the issue as completed when open; resolves true when it is closed afterwards. */
  closeIssue?(issue: number): Promise<boolean>;
}

export const isSha = (sha: string) => /^[0-9a-f]{40}$/.test(sha);
export const isBranch = (branch: string) => /^spec\/\d{3}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branch);

export function checkConfig(config: GitHubConfig): void {
  if (
    !/^[a-z0-9-]+$/i.test(config.owner) ||
    !/^[a-z0-9_.-]+$/i.test(config.repo) ||
    config.repo === '.' ||
    config.repo === '..' ||
    !Number.isSafeInteger(config.appId) ||
    config.appId < 1
  )
    throw new Error('Configure github.owner, github.repo and github.appId');
}

async function authorize(input: DeliveryTarget, transport: DeliveryTransport): Promise<void> {
  if (!input.armed) throw new Error('Factory is disarmed');
  checkConfig(input);
  if (
    !isBranch(input.branch) ||
    !isSha(input.sha) ||
    !Number.isSafeInteger(input.issue) ||
    input.issue < 1
  ) {
    throw new Error('Expected a verified spec branch, commit and issue');
  }
  await transport.verifyIdentity(input);
}

function match(input: DeliveryTarget, pr: PullRequest, requireHead: boolean): void {
  const fullName = `${input.owner}/${input.repo}`.toLowerCase();
  if (
    !Number.isSafeInteger(pr.number) ||
    pr.number < 1 ||
    pr.headRepository.toLowerCase() !== fullName ||
    pr.baseRepository.toLowerCase() !== fullName ||
    pr.baseRef !== 'develop' ||
    pr.headRef !== input.branch ||
    (requireHead && pr.headSha !== input.sha) ||
    !new RegExp(`^Closes #${input.issue}\\s*$`, 'im').test(pr.body ?? '')
  )
    throw new Error(
      'Pull request repository, branch, head or closing issue conflicts with delivery',
    );
}

async function openPullRequest(input: DeliveryTarget, transport: DeliveryTransport) {
  const prs = await transport.findPullRequests(input.branch);
  if (prs.length > 1) throw new Error('Multiple open pull requests match the spec branch');
  const pr = prs[0];
  if (pr) {
    match(input, pr, false);
    if (pr.state !== 'open' || pr.merged) throw new Error('Expected an open pull request');
  }
  return pr;
}

export async function publishSpec(
  input: DeliveryTarget,
  transport: DeliveryTransport,
): Promise<PullRequest> {
  await authorize(input, transport);
  const existing = await openPullRequest(input, transport);
  const previous = await transport.branchHead(input.branch);
  if (previous !== input.sha) {
    await transport.push(input.branch, input.sha);
    if ((await transport.branchHead(input.branch)) !== input.sha)
      throw new Error('Published branch head could not be verified');
  }
  let pr = existing
    ? await transport.pullRequest(existing.number)
    : await transport.createPullRequest(input.branch, `Closes #${input.issue}`);
  let retried = false;
  if (existing) {
    // The branch can advance before GitHub refreshes its pull request view.
    // Only the exact pre-push SHA shared by both views is eligible for a reread.
    const staleHead =
      previous && isSha(previous) && previous !== input.sha && existing.headSha === previous
        ? previous
        : null;
    for (const delay of [250, 500, 1000]) {
      if (!staleHead || pr.headSha !== staleHead) break;
      match(input, pr, false);
      if (pr.number !== existing.number || pr.state !== 'open' || pr.merged)
        throw new Error('Published pull request changed during verification');
      await new Promise((resolve) => setTimeout(resolve, delay));
      if ((await transport.branchHead(input.branch)) !== input.sha)
        throw new Error('Published branch head changed during verification');
      retried = true;
      pr = await transport.pullRequest(existing.number);
    }
    if (pr.number !== existing.number) throw new Error('Published pull request number changed');
  }
  match(input, pr, true);
  if (pr.state !== 'open' || pr.merged) throw new Error('Published pull request is no longer open');
  if (retried && (await transport.branchHead(input.branch)) !== input.sha)
    throw new Error('Published branch head changed during verification');
  return pr;
}

export interface MergeTarget extends DeliveryTarget {
  pr: number;
  expectedMergeSha?: string;
  evidence: {
    headSha: string;
    validated: boolean;
    approved: boolean;
    fullGate: boolean;
  };
}

export async function mergeSpec(input: MergeTarget, transport: DeliveryTransport) {
  await authorize(input, transport);
  const evidence = input.evidence;
  if (
    !Number.isSafeInteger(input.pr) ||
    input.pr < 1 ||
    evidence.headSha !== input.sha ||
    !evidence.validated ||
    !evidence.approved ||
    !evidence.fullGate
  ) {
    throw new Error(
      'Current head requires verified validation, independent review and full gate evidence',
    );
  }
  let pr = await transport.pullRequest(input.pr);
  const checkPullRequest = (candidate: PullRequest) => {
    match(input, candidate, true);
    if (candidate.number !== input.pr) throw new Error('Pull request number conflicts with review');
  };
  checkPullRequest(pr);
  if (input.expectedMergeSha && (!pr.merged || pr.mergeSha !== input.expectedMergeSha))
    throw new Error('Remote merge disagrees with the recorded ledger evidence');
  if (!pr.merged) {
    const existing = await openPullRequest(input, transport);
    if (
      pr.state !== 'open' ||
      existing?.number !== input.pr ||
      (await transport.branchHead(input.branch)) !== input.sha
    ) {
      throw new Error('Reviewed pull request or its remote branch has changed');
    }
    const checks = await transport.requiredChecks(pr);
    for (const name of ['gate', 'commits']) {
      const candidates = checks.filter((check) => check.name === name);
      const check = candidates[0];
      if (
        candidates.length !== 1 ||
        !check?.trusted ||
        check.headSha !== input.sha ||
        check.conclusion !== 'success'
      ) {
        throw new Error(
          `Required GitHub Actions check ${name} is missing, ambiguous or unsuccessful`,
        );
      }
    }
    pr = await transport.pullRequest(input.pr);
    checkPullRequest(pr);
    if (
      pr.state !== 'open' ||
      pr.merged ||
      (await transport.branchHead(input.branch)) !== input.sha
    )
      throw new Error('Pull request state or remote branch changed during merge checks');
    await transport.postMergeGate(input.sha);
    await transport.merge(input.pr, input.sha);
    pr = await transport.pullRequest(input.pr);
    checkPullRequest(pr);
  }
  if (
    pr.state !== 'closed' ||
    !pr.merged ||
    !pr.mergeSha ||
    !isSha(pr.mergeSha) ||
    !(await transport.verifyMerge(pr))
  ) {
    throw new Error('Could not verify the identical protected merge in develop');
  }
  return { pr: pr.number, sha: input.sha, mergeSha: pr.mergeSha };
}
