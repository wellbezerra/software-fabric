import { GitHubClient, GitHubError } from './client.ts';
import {
  type DeliveryTransport,
  type GitHubConfig,
  isBranch,
  isSha,
  type PullRequest,
} from './policy.ts';
import { pushCommit } from './push.ts';

interface RemotePullRequest {
  number: number;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } | null };
  body: string | null;
  state: 'open' | 'closed';
  merged?: boolean;
  merge_commit_sha: string | null;
  merged_by?: { login: string } | null;
}

interface CheckRun {
  name: string;
  head_sha: string;
  conclusion: string | null;
  status: string;
  check_suite: { id: number } | null;
  app: { id: number; slug: string } | null;
}
interface WorkflowRun {
  run_number: number;
  status: string;
  conclusion: string | null;
  check_suite_id: number;
  head_sha: string;
  head_branch: string;
  event: string;
  path: string;
  head_repository: { full_name: string } | null;
  repository: { full_name: string } | null;
}

const gate = 'factory/merge-gate';

function normalize(pr: RemotePullRequest): PullRequest {
  return {
    number: pr.number,
    headRepository: pr.head.repo?.full_name ?? '',
    baseRepository: pr.base.repo?.full_name ?? '',
    headRef: pr.head.ref,
    baseRef: pr.base.ref,
    headSha: pr.head.sha,
    body: pr.body,
    state: pr.state,
    merged: pr.merged === true,
    mergeSha: pr.merge_commit_sha,
  };
}

export class GitHubDelivery implements DeliveryTransport {
  readonly #client: GitHubClient;
  readonly #push: (branch: string, sha: string) => void;

  constructor(
    root: string,
    config: GitHubConfig,
    token: string | undefined,
    fetcher?: typeof fetch,
  ) {
    this.#client = new GitHubClient(config, token, fetcher);
    const { owner, repo } = this.#client.config;
    this.#push = (branch, sha) =>
      pushCommit(root, `https://github.com/${owner}/${repo}.git`, branch, sha, token ?? '');
  }

  verifyIdentity(config: GitHubConfig) {
    return this.#client.verifyIdentity(config);
  }

  async branchHead(branch: string) {
    try {
      const ref = await this.#client.request<{ ref: string; object: { sha: string } }>(
        'GET',
        `/git/ref/heads/${encodeURIComponent(branch)}`,
      );
      if (ref.ref !== `refs/heads/${branch}` || !isSha(ref.object.sha)) {
        throw new Error('Unexpected GitHub branch identity');
      }
      return ref.object.sha;
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return null;
      throw error;
    }
  }

  async push(branch: string, sha: string) {
    void this.#client.botLogin;
    this.#push(branch, sha);
  }

  async findPullRequests(branch: string) {
    const query = new URLSearchParams({
      state: 'open',
      head: `${this.#client.config.owner}:${branch}`,
    });
    const prs = await this.#client.list<RemotePullRequest>(`/pulls?${query}`);
    return prs.map(normalize);
  }

  async createPullRequest(branch: string, body: string) {
    if (!isBranch(branch)) throw new Error('Invalid spec ref for publication');
    return normalize(
      await this.#client.request<RemotePullRequest>('POST', '/pulls', {
        head: branch,
        base: 'develop',
        title: branch.slice(5),
        body,
      }),
    );
  }

  async pullRequest(number: number) {
    return normalize(await this.#client.request<RemotePullRequest>('GET', `/pulls/${number}`));
  }

  async #checks(sha: string, name?: string) {
    const query = new URLSearchParams({ filter: 'latest', per_page: '100' });
    if (name) query.set('check_name', name);
    const result = await this.#client.request<{ total_count: number; check_runs: CheckRun[] }>(
      'GET',
      `/commits/${sha}/check-runs?${query}`,
    );
    if (result.total_count !== result.check_runs.length)
      throw new Error('Ambiguous or truncated check runs');
    return result.check_runs;
  }

  async requiredChecks(pr: PullRequest) {
    const query = new URLSearchParams({
      event: 'pull_request',
      head_sha: pr.headSha,
      per_page: '100',
    });
    const result = await this.#client.request<{
      total_count: number;
      workflow_runs: WorkflowRun[];
    }>('GET', `/actions/workflows/ci.yml/runs?${query}`);
    if (result.total_count !== result.workflow_runs.length)
      throw new Error('Ambiguous or truncated CI workflow runs');
    const workflow = '/contents/.github/workflows/ci.yml?ref=';
    const [baseWorkflow, headWorkflow] = await Promise.all([
      this.#client.request<{ sha: string }>('GET', `${workflow}develop`),
      this.#client.request<{ sha: string }>('GET', `${workflow}${pr.headSha}`),
    ]);
    const trustedWorkflow = isSha(baseWorkflow.sha) && baseWorkflow.sha === headWorkflow.sha;
    const { owner, repo } = this.#client.config;
    const repository = `${owner}/${repo}`.toLowerCase();
    const runs = result.workflow_runs.filter(
      (run) =>
        run.event === 'pull_request' &&
        run.head_sha === pr.headSha &&
        run.head_branch === pr.headRef &&
        run.path === '.github/workflows/ci.yml' &&
        run.repository?.full_name.toLowerCase() === repository &&
        run.head_repository?.full_name.toLowerCase() === repository,
    );
    // The current run is the one with the highest run_number; older runs are superseded.
    const current = runs.reduce<WorkflowRun | undefined>(
      (best, run) => (best && best.run_number >= run.run_number ? best : run),
      undefined,
    );
    const superseded = new Set(
      runs.filter((run) => run !== current).map((run) => run.check_suite_id),
    );
    const checks = (await this.#checks(pr.headSha))
      .filter(
        (run) =>
          !(
            run.check_suite !== null &&
            superseded.has(run.check_suite.id) &&
            run.check_suite.id !== current?.check_suite_id
          ),
      )
      .map((run) => ({
        name: run.name,
        headSha: run.head_sha,
        conclusion: run.status === 'completed' ? run.conclusion : null,
        trusted:
          trustedWorkflow &&
          run.app?.slug === 'github-actions' &&
          run.app.id === 15368 &&
          run.check_suite !== null &&
          run.check_suite.id === current?.check_suite_id,
      }));
    const passes = (name: string) => {
      const found = checks.filter((check) => check.name === name);
      const [check] = found;
      return (
        found.length === 1 &&
        check?.trusted === true &&
        check.headSha === pr.headSha &&
        check.conclusion === 'success'
      );
    };
    if (
      current &&
      passes('gate') &&
      passes('commits') &&
      (current.status !== 'completed' || current.conclusion !== 'success')
    )
      throw new Error(`CI run ${current.run_number} of the reviewed head is not successful`);
    return checks;
  }

  async postMergeGate(sha: string) {
    if (!isSha(sha)) throw new Error('Invalid merge gate commit');
    const checks = await this.#checks(sha, gate);
    const existing = checks[0];
    if (
      checks.length > 1 ||
      (existing &&
        (existing.name !== gate ||
          existing.head_sha !== sha ||
          existing.app?.id !== this.#client.config.appId ||
          existing.status !== 'completed' ||
          existing.conclusion !== 'success'))
    )
      throw new Error('Conflicting factory merge gate already exists');
    if (existing) return;
    const result = await this.#client.request<CheckRun>('POST', '/check-runs', {
      name: gate,
      head_sha: sha,
      status: 'completed',
      conclusion: 'success',
    });
    if (
      result.name !== gate ||
      result.head_sha !== sha ||
      result.app?.id !== this.#client.config.appId ||
      result.status !== 'completed' ||
      result.conclusion !== 'success'
    ) {
      throw new Error('Could not verify the published merge gate');
    }
  }

  async merge(number: number, sha: string) {
    const pr = await this.pullRequest(number);
    const { owner, repo } = this.#client.config;
    const repository = `${owner}/${repo}`.toLowerCase();
    if (
      pr.number !== number ||
      pr.baseRef !== 'develop' ||
      pr.state !== 'open' ||
      pr.headSha !== sha ||
      !isSha(sha) ||
      !isBranch(pr.headRef) ||
      pr.baseRepository.toLowerCase() !== repository ||
      pr.headRepository.toLowerCase() !== repository
    ) {
      throw new Error('GitHub pull request is no longer eligible for protected merge');
    }
    const result = await this.#client.request<{ merged: boolean }>(
      'PUT',
      `/pulls/${number}/merge`,
      {
        sha,
        merge_method: 'merge',
      },
    );
    if (result.merged !== true) throw new Error('GitHub did not confirm the protected merge');
  }

  async verifyMerge(pr: PullRequest) {
    const result = await this.#client.request<RemotePullRequest>('GET', `/pulls/${pr.number}`);
    if (
      result.number !== pr.number ||
      result.state !== 'closed' ||
      result.merged !== true ||
      result.merge_commit_sha !== pr.mergeSha ||
      result.head.sha !== pr.headSha ||
      result.base.ref !== 'develop' ||
      result.merged_by?.login !== this.#client.botLogin ||
      !pr.mergeSha ||
      !isSha(pr.mergeSha)
    )
      return false;
    const comparison = await this.#client.request<{
      status: string;
      merge_base_commit: { sha: string };
    }>('GET', `/compare/${pr.mergeSha}...develop`);
    return (
      comparison.merge_base_commit.sha === pr.mergeSha &&
      (comparison.status === 'ahead' || comparison.status === 'identical')
    );
  }

  async closeIssue(issue: number) {
    const path = `/issues/${issue}`;
    const current = await this.#client.request<{ state: string; pull_request?: unknown }>(
      'GET',
      path,
    );
    if (current.pull_request) return false;
    if (current.state === 'closed') return true;
    const result = await this.#client.request<{ state: string }>('PATCH', path, {
      state: 'closed',
      state_reason: 'completed',
    });
    if (result.state === 'closed') return true;
    return (await this.#client.request<{ state: string }>('GET', path)).state === 'closed';
  }
}
