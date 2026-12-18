import { GitHubClient, GitHubError } from '../github/index.ts';
import { LedgerError } from '../ledger/index.ts';
import type {
  FieldValue,
  ProjectAdapter,
  ProjectIssue,
  ProjectPull,
  ProjectSnapshot,
} from './types.ts';

interface IssueResponse {
  number: number;
  node_id: string;
  title: string;
  milestone: { number: number } | null;
  labels: { name: string }[];
  pull_request?: unknown;
}

interface Connection<T> {
  nodes: (T | null)[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const pageInfo = 'pageInfo { hasNextPage endCursor }';

function issueFrom(issue: IssueResponse): ProjectIssue {
  if (issue.pull_request || !issue.node_id)
    throw new LedgerError('expected a GitHub issue identity');
  return {
    number: issue.number,
    id: issue.node_id,
    title: issue.title,
    milestone: issue.milestone?.number ?? null,
    labels: issue.labels.map(({ name }) => name),
  };
}

interface RawField {
  __typename: string;
  id: string;
  name: string;
  dataType?: string;
  options?: { id: string; name: string }[];
  configuration?: {
    iterations: { id: string; title: string }[];
    completedIterations: { id: string; title: string }[];
  };
}

type RawValue = { field?: { id: string } } & Partial<{
  optionId: string;
  iterationId: string;
  text: string;
  number: number;
}>;

interface RawItem {
  id: string;
  content: { id: string } | null;
  fieldValues: Connection<RawValue>;
}

const valueFields = `
  ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2SingleSelectField { id } } }
  ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2IterationField { id } } }
  ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2Field { id } } }
  ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2Field { id } } }
`;

function toField(feature: RawField): ProjectSnapshot['fields'][number] {
  const { id, name, configuration } = feature;
  if (feature.__typename === 'ProjectV2SingleSelectField')
    return { id, name, type: 'select', options: feature.options ?? [] };
  if (configuration) {
    const options = [...configuration.iterations, ...configuration.completedIterations].map(
      ({ id: iterationId, title }) => ({ id: iterationId, name: title }),
    );
    return { id, name, type: 'iteration', options };
  }
  return {
    id,
    name,
    type:
      feature.dataType === 'TEXT'
        ? 'text'
        : feature.dataType === 'NUMBER'
          ? 'number'
          : 'unsupported',
  };
}

function valueFrom(value: RawValue): FieldValue | undefined {
  if (value.optionId !== undefined) return { singleSelectOptionId: value.optionId };
  if (value.iterationId !== undefined) return { iterationId: value.iterationId };
  if (value.text !== undefined) return { text: value.text };
  if (typeof value.number === 'number') return { number: value.number };
}

async function all<T>(read: (cursor: string | null) => Promise<Connection<T>>): Promise<T[]> {
  const values: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    const page = await read(cursor);
    for (const value of page.nodes) if (value !== null) values.push(value);
    if (!page.pageInfo.hasNextPage) return values;
    cursor = page.pageInfo.endCursor;
    if (!cursor || seen.has(cursor)) throw new LedgerError('invalid GitHub pagination cursor');
    seen.add(cursor);
  }
}

export class GitHubProjectAdapter implements ProjectAdapter {
  private client: GitHubClient;
  private owner: string;
  private repo: string;

  constructor(
    config: { owner: string; repo: string; appId: number },
    token: string | undefined,
    fetcher?: typeof fetch,
  ) {
    this.client = new GitHubClient(config, token, fetcher);
    this.owner = config.owner;
    this.repo = config.repo;
  }

  verifyIdentity() {
    return this.client.verifyIdentity();
  }

  milestones() {
    return this.client.list<{ title: string; number: number }>('/milestones?state=all');
  }

  async issue(number: number) {
    try {
      return issueFrom(await this.client.request<IssueResponse>('GET', `/issues/${number}`));
    } catch (error) {
      if (error instanceof GitHubError)
        throw new LedgerError(`cannot verify GitHub issue #${number} (HTTP ${error.status})`);
      throw error;
    }
  }

  async issues() {
    const issues = await this.client.list<IssueResponse>('/issues?state=all');
    return issues.filter((issue) => !issue.pull_request).map(issueFrom);
  }

  async createIssue(title: string, milestone: number) {
    return issueFrom(
      await this.client.request<IssueResponse>('POST', '/issues', { title, milestone }),
    );
  }

  async linkedBranches(issueNumber: number) {
    const branches = await all<{
      ref: { name: string; repository: { nameWithOwner: string } } | null;
    }>(async (after) => {
      const response = await this.client.graphql<{
        repository: {
          issue: {
            linkedBranches: Connection<{
              ref: { name: string; repository: { nameWithOwner: string } } | null;
            }>;
          } | null;
        } | null;
      }>(
        `
          query FactoryLinkedBranches($owner: String!, $repo: String!, $number: Int!, $after: String) {
            repository(owner: $owner, name: $repo) {
              issue(number: $number) {
                linkedBranches(first: 100, after: $after) {
                  nodes { ref { name repository { nameWithOwner } } }
                  ${pageInfo}
                }
              }
            }
          }
        `,
        { owner: this.owner, repo: this.repo, number: issueNumber, after },
      );
      const issue = response.repository?.issue;
      if (!issue)
        throw new LedgerError(`cannot verify Development links for issue #${issueNumber}`);
      return issue.linkedBranches;
    });
    return branches.flatMap(({ ref }) =>
      ref?.repository.nameWithOwner.toLowerCase() === `${this.owner}/${this.repo}`.toLowerCase()
        ? [ref.name]
        : [],
    );
  }

  async pulls(base: 'develop' | 'main', heads?: string[]): Promise<ProjectPull[]> {
    interface PullResponse extends IssueResponse {
      body: string | null;
      state: string;
      head: { ref: string; repo: { full_name: string } | null };
      base: { ref: string; repo: { full_name: string } | null };
      assignees: { login: string }[];
    }
    const paths =
      heads === undefined
        ? [`/pulls?state=all&base=${base}`]
        : [...new Set(heads)].map(
            (head) =>
              `/pulls?state=all&base=${base}&head=${encodeURIComponent(`${this.owner}:${head}`)}`,
          );
    const pulls = (
      await Promise.all(paths.map((path) => this.client.list<PullResponse>(path)))
    ).flat();
    const active: PullResponse[] = [];
    for (const pull of pulls) {
      if (pull.state === 'open') active.push(pull);
      else {
        const current = await this.client.request<PullResponse & { merged: boolean }>(
          'GET',
          `/pulls/${pull.number}`,
        );
        if (current.merged) active.push(current);
      }
    }
    return active.map((pull) => ({
      number: pull.number,
      id: pull.node_id,
      body: pull.body ?? '',
      head: pull.head.ref,
      base: pull.base.ref,
      headRepository: pull.head.repo?.full_name ?? '',
      baseRepository: pull.base.repo?.full_name ?? '',
      assignees: pull.assignees.map(({ login }) => login),
      labels: pull.labels.map(({ name }) => name),
      milestone: pull.milestone?.number ?? null,
    }));
  }

  async project(): Promise<ProjectSnapshot> {
    const result = await this.client.graphql<{
      repository: { owner: { projectV2: { id: string; viewerCanUpdate: boolean } | null } } | null;
    }>(
      `
      query FactoryProject($owner: String!, $repo: String!) {
        repository(owner: $owner, name: $repo) {
          owner {
            ... on User { projectV2(number: 6) { id viewerCanUpdate } }
            ... on Organization { projectV2(number: 6) { id viewerCanUpdate } }
          }
        }
      }
    `,
      { owner: this.owner, repo: this.repo },
    );
    const project = result.repository?.owner.projectV2;
    if (!project?.id) throw new LedgerError('cannot access GitHub Project #6');
    if (project.viewerCanUpdate === false)
      throw new LedgerError('the GitHub App needs write access to Project #6');
    const { id } = project;
    const fields = await all<RawField>(async (after) => {
      const data = await this.client.graphql<{ node: { fields: Connection<RawField> } }>(
        `
        query FactoryProjectFields($id: ID!, $after: String) {
          node(id: $id) {
            ... on ProjectV2 {
              fields(first: 100, after: $after) {
                nodes {
                  __typename
                  ... on ProjectV2FieldCommon { id name }
                  ... on ProjectV2Field { dataType }
                  ... on ProjectV2SingleSelectField { options { id name } }
                  ... on ProjectV2IterationField {
                    configuration { iterations { id title } completedIterations { id title } }
                  }
                }
                ${pageInfo}
              }
            }
          }
        }
      `,
        { id, after },
      );
      return data.node.fields;
    });
    const rawItems = await all<RawItem>(async (after) => {
      const data = await this.client.graphql<{ node: { items: Connection<RawItem> } }>(
        `
        query FactoryProjectItems($id: ID!, $after: String) {
          node(id: $id) {
            ... on ProjectV2 {
              items(first: 50, after: $after) {
                nodes {
                  id
                  content { ... on Issue { id } ... on PullRequest { id } }
                  fieldValues(first: 20) { nodes { ${valueFields} } ${pageInfo} }
                }
                ${pageInfo}
              }
            }
          }
        }
      `,
        { id, after },
      );
      return data.node.items;
    });
    const items: ProjectSnapshot['items'] = [];
    for (const item of rawItems) {
      if (!item.content?.id) continue;
      const fields = await all<RawValue>(async (after) => {
        if (after === null) return item.fieldValues;
        const data = await this.client.graphql<{ node: { fieldValues: Connection<RawValue> } }>(
          `
          query FactoryProjectItemValues($id: ID!, $after: String!) {
            node(id: $id) {
              ... on ProjectV2Item {
                fieldValues(first: 100, after: $after) { nodes { ${valueFields} } ${pageInfo} }
              }
            }
          }
        `,
          { id: item.id, after },
        );
        return data.node.fieldValues;
      });
      const values: Record<string, FieldValue> = {};
      for (const field of fields) {
        const value = valueFrom(field);
        if (field.field?.id && value) values[field.field.id] = value;
      }
      items.push({ id: item.id, contentId: item.content.id, values });
    }
    return { id, fields: fields.map(toField), items };
  }

  async updatePull(number: number, changes: Parameters<ProjectAdapter['updatePull']>[1]) {
    await this.client.request('PATCH', `/issues/${number}`, changes);
  }

  async addItem(projectId: string, contentId: string) {
    const data = await this.client.graphql<{ addProjectV2ItemById: { item: { id: string } } }>(
      `
      mutation FactoryAddProjectItem($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }
    `,
      { projectId, contentId },
    );
    const id = data.addProjectV2ItemById?.item?.id;
    if (!id) throw new LedgerError('cannot verify new Project #6 item');
    return id;
  }

  async setField(projectId: string, itemId: string, fieldId: string, value: FieldValue) {
    const data = await this.client.graphql<{
      updateProjectV2ItemFieldValue: { projectV2Item: { id: string } };
    }>(
      `
      mutation FactorySetProjectField($projectId: ID!, $itemId: ID!, $fieldId: ID!, $value: ProjectV2FieldValue!) {
        updateProjectV2ItemFieldValue(input: {
          projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: $value
        }) { projectV2Item { id } }
      }
    `,
      { projectId, itemId, fieldId, value },
    );
    if (data.updateProjectV2ItemFieldValue?.projectV2Item?.id !== itemId)
      throw new LedgerError('cannot verify Project #6 field update');
  }
}
