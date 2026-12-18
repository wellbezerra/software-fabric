import { GitHubClient, GitHubError } from '../github/index.ts';
import { LedgerError } from '../ledger/index.ts';
import { GitHubProjectAdapter, type ProjectAdapter } from '../project/index.ts';
import type { ReleaseAdapter, ReleasePull, ReleaseReview } from './types.ts';

interface RemotePull {
  number: number;
  node_id: string;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  merged?: boolean;
  merge_commit_sha: string | null;
  merged_by?: { login: string } | null;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } | null };
  assignees: { login: string }[];
  labels: { name: string }[];
  milestone: { number: number } | null;
}

function pull(remote: RemotePull): ReleasePull {
  return {
    number: remote.number,
    id: remote.node_id,
    title: remote.title,
    body: remote.body ?? '',
    head: remote.head.ref,
    base: remote.base.ref,
    headSha: remote.head.sha,
    headRepository: remote.head.repo?.full_name ?? '',
    baseRepository: remote.base.repo?.full_name ?? '',
    assignees: remote.assignees.map(({ login }) => login),
    labels: remote.labels.map(({ name }) => name),
    milestone: remote.milestone?.number ?? null,
    state: remote.state,
    merged: remote.merged === true,
    mergeSha: remote.merge_commit_sha,
    mergedBy: remote.merged_by?.login ?? null,
  };
}

/** Production adapter: the SPEC-011 App transport plus the SPEC-012 Project adapter. */
export class GitHubReleaseAdapter implements ReleaseAdapter {
  readonly #client: GitHubClient;
  readonly #project: ProjectAdapter;
  readonly #owner: string;
  readonly #repo: string;

  constructor(
    config: { owner: string; repo: string; appId: number },
    token: string | undefined,
    fetcher?: typeof fetch,
  ) {
    this.#client = new GitHubClient(config, token, fetcher);
    this.#project = new GitHubProjectAdapter(config, token, fetcher);
    this.#owner = config.owner;
    this.#repo = config.repo;
  }

  async verifyIdentity() {
    await this.#client.verifyIdentity();
    await this.#project.verifyIdentity();
  }
  milestones() {
    return this.#project.milestones();
  }
  project() {
    return this.#project.project();
  }
  addItem(projectId: string, contentId: string) {
    return this.#project.addItem(projectId, contentId);
  }
  setField(...args: Parameters<ProjectAdapter['setField']>) {
    return this.#project.setField(...args);
  }
  updatePull(...args: Parameters<ProjectAdapter['updatePull']>) {
    return this.#project.updatePull(...args);
  }
  issue(number: number) {
    return this.#project.issue(number);
  }

  async #missing<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return null;
      throw error;
    }
  }

  async branchHead(branch: string) {
    const ref = await this.#missing(() =>
      this.#client.request<{ ref: string; object: { sha: string } }>(
        'GET',
        `/git/ref/heads/${encodeURIComponent(branch)}`,
      ),
    );
    if (!ref) return null;
    if (ref.ref !== `refs/heads/${branch}`) throw new LedgerError('unexpected branch identity');
    return ref.object.sha;
  }

  async releasePulls() {
    const head = encodeURIComponent(`${this.#owner}:develop`);
    const listed = await this.#client.list<RemotePull>(`/pulls?state=all&head=${head}`);
    const pulls: ReleasePull[] = [];
    for (const item of listed) {
      pulls.push(pull(await this.#client.request<RemotePull>('GET', `/pulls/${item.number}`)));
    }
    return pulls;
  }

  async createPull(title: string, body: string) {
    return pull(
      await this.#client.request<RemotePull>('POST', '/pulls', {
        head: 'develop',
        base: 'main',
        title,
        body,
      }),
    );
  }

  async setPullText(number: number, text: { title: string; body: string }) {
    await this.#client.request('PATCH', `/pulls/${number}`, text);
  }

  async developmentIssues(number: number) {
    const found: number[] = [];
    let after: string | null = null;
    for (let page = 0; page < 100; page++) {
      const data: {
        repository: {
          pullRequest: {
            closingIssuesReferences: {
              nodes: ({ number: number; repository: { nameWithOwner: string } } | null)[];
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
            };
          } | null;
        } | null;
      } = await this.#client.graphql(
        `query FactoryDevelopment($owner: String!, $repo: String!, $number: Int!, $after: String) {
          repository(owner: $owner, name: $repo) {
            pullRequest(number: $number) {
              closingIssuesReferences(first: 100, after: $after) {
                nodes { number repository { nameWithOwner } }
                pageInfo { hasNextPage endCursor }
              }
            }
          }
        }`,
        { owner: this.#owner, repo: this.#repo, number, after },
      );
      const refs = data.repository?.pullRequest?.closingIssuesReferences;
      if (!refs) throw new LedgerError(`cannot read Development links of PR #${number}`);
      for (const node of refs.nodes) {
        if (
          node &&
          node.repository.nameWithOwner.toLowerCase() ===
            `${this.#owner}/${this.#repo}`.toLowerCase()
        )
          found.push(node.number);
      }
      if (!refs.pageInfo.hasNextPage) return found;
      after = refs.pageInfo.endCursor;
    }
    throw new LedgerError('Development links exceeded the pagination limit');
  }

  async reviews(number: number): Promise<ReleaseReview[]> {
    const reviews = await this.#client.list<{
      user: { login: string } | null;
      state: string;
      commit_id: string;
    }>(`/pulls/${number}/reviews`);
    return reviews.flatMap((r) =>
      r.user ? [{ login: r.user.login, state: r.state, commit: r.commit_id }] : [],
    );
  }

  async issuesLabeled(label: string) {
    const issues = await this.#client.list<{ number: number; pull_request?: unknown }>(
      `/issues?state=all&labels=${encodeURIComponent(label)}`,
    );
    return issues.filter((i) => !i.pull_request).map(({ number }) => number);
  }

  async addLabel(issue: number, label: string) {
    await this.#client.request('POST', `/issues/${issue}/labels`, { labels: [label] });
  }

  async tag(name: string) {
    const ref = await this.#missing(() =>
      this.#client.request<{ ref: string; object: { sha: string; type: string } }>(
        'GET',
        `/git/ref/tags/${encodeURIComponent(name)}`,
      ),
    );
    if (!ref) return null;
    if (ref.ref !== `refs/tags/${name}`) throw new LedgerError('unexpected tag identity');
    // An annotated tag object is not the commit: report it as a different identity.
    return ref.object.type === 'commit' ? ref.object.sha : `tag-object:${ref.object.sha}`;
  }

  async createTag(name: string, sha: string) {
    await this.#client.request('POST', '/git/refs', { ref: `refs/tags/${name}`, sha });
  }
}
