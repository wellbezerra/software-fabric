import type { SchemaSet } from '../contracts/index.ts';
import { LedgerError, verify } from '../ledger/index.ts';
import { readSpec } from '../workflow/repository.ts';
import { projectConfig } from './config.ts';
import { GitHubProjectAdapter } from './github.ts';
import type {
  FieldValue,
  ProjectAdapter,
  ProjectIssue,
  ProjectPull,
  ProjectSnapshot,
} from './types.ts';

export { projectEnabled } from './config.ts';
export { GitHubProjectAdapter } from './github.ts';
export type {
  FieldValue,
  ProjectAdapter,
  ProjectIssue,
  ProjectPull,
  ProjectSnapshot,
} from './types.ts';

type Values = Record<string, FieldValue>;
type Config = ReturnType<typeof projectConfig>;

function unique<T>(matches: T[], description: string): T {
  if (matches.length !== 1 || matches[0] === undefined)
    throw new LedgerError(`${matches.length > 1 ? 'ambiguous' : 'missing'} ${description}`);
  return matches[0];
}

function field(project: ProjectSnapshot, name: string, value: string): Values {
  const feature = unique(
    project.fields.filter((field) => field.name === name),
    `Project #6 field ${name}`,
  );
  const { id } = feature;
  if (feature.type === 'text') return { [id]: { text: value } };
  if (
    feature.type === 'number' &&
    /^-?\d+(?:\.\d+)?$/.test(value) &&
    Number.isFinite(Number(value))
  )
    return { [id]: { number: Number(value) } };
  if (feature.type === 'select' || feature.type === 'iteration') {
    const option = unique(
      (feature.options ?? []).filter((option) =>
        name === 'Kind' ? option.name.toLowerCase() === value.toLowerCase() : option.name === value,
      ),
      `Project #6 ${name} option "${value}"`,
    );
    return feature.type === 'select'
      ? { [id]: { singleSelectOptionId: option.id } }
      : { [id]: { iterationId: option.id } };
  }
  throw new LedgerError(`unsupported Project #6 field type or value for ${name}`);
}

function itemFor(project: ProjectSnapshot, content: string) {
  if (!content) throw new LedgerError('missing GitHub content identity');
  const matches = project.items.filter(({ contentId }) => contentId === content);
  if (matches.length > 1) throw new LedgerError('ambiguous Project #6 item for GitHub content');
  return matches[0];
}

export function desired(
  project: ProjectSnapshot,
  config: { sprint?: string | undefined; size?: string | undefined },
  status: string,
  kind: string,
): Values {
  return {
    ...field(project, 'Workspace', 'software-factory'),
    ...field(project, 'Kind', kind),
    ...field(project, 'Status', status),
    ...(config.sprint === undefined ? {} : field(project, 'Sprint', config.sprint)),
    ...(config.size === undefined ? {} : field(project, 'Size', config.size)),
  };
}

async function applyItem(
  adapter: Pick<ProjectAdapter, 'addItem' | 'setField'>,
  project: ProjectSnapshot,
  content: string,
  values: Values,
) {
  const item = itemFor(project, content);
  const id = item?.id ?? (await adapter.addItem(project.id, content));
  for (const [fieldId, value] of Object.entries(values)) {
    if (JSON.stringify(item?.values[fieldId]) !== JSON.stringify(value))
      await adapter.setField(project.id, id, fieldId, value);
  }
}

export async function applyPull(
  adapter: Pick<ProjectAdapter, 'updatePull' | 'addItem' | 'setField'>,
  project: ProjectSnapshot,
  pull: ProjectPull,
  owner: string,
  milestone: number | null,
  labels: string[],
  fields: Values,
) {
  const changes: Parameters<ProjectAdapter['updatePull']>[1] = {};
  if (!pull.assignees.some((assignee) => assignee.toLowerCase() === owner.toLowerCase()))
    changes.assignees = [...pull.assignees, owner];
  const missing = labels.filter(
    (label) => !pull.labels.some((existing) => existing.toLowerCase() === label.toLowerCase()),
  );
  if (missing.length) changes.labels = [...new Set([...pull.labels, ...missing])];
  if (milestone !== null && pull.milestone !== milestone) changes.milestone = milestone;
  if (Object.keys(changes).length) await adapter.updatePull(pull.number, changes);
  await applyItem(adapter, project, pull.id, fields);
}

function sameRepository(pull: ProjectPull, config: Config) {
  const name = `${config.github.owner}/${config.github.repo}`.toLowerCase();
  return pull.headRepository.toLowerCase() === name && pull.baseRepository.toLowerCase() === name;
}

function checksPulls(
  pulls: ProjectPull[],
  config: Config,
  prefix: string,
  linkedBranches: string[],
  issue: number,
) {
  const implementation: ProjectPull[] = [];
  const specText: ProjectPull[] = [];
  for (const pull of pulls) {
    if (!sameRepository(pull, config) || pull.base !== 'develop') continue;
    const linked = linkedBranches.includes(pull.head);
    const implementationHead = pull.head.startsWith(prefix);
    if (!implementationHead && !linked) continue;
    const closing = /\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s+(?:[\w.-]+\/[\w.-]+)?#\d+\b/gi;
    const references = [...pull.body.matchAll(closing)].map(([match]) => match);
    if (
      !linked &&
      references.length === 1 &&
      new RegExp(`^Closes\\s+#${issue}$`, 'i').test(references[0] ?? '')
    ) {
      implementation.push(pull);
    } else if (linked && references.length === 0) {
      specText.push(pull);
    } else {
      const prerequisite = !linked
        ? `requires Closes #${issue} for an implementation PR`
        : `requires an issue-linked development branch without a closing keyword for #${issue}`;
      throw new LedgerError(`PR #${pull.number} ${prerequisite}`);
    }
  }
  if (implementation.length > 1 || specText.length > 1)
    throw new LedgerError('ambiguous implementation or spec-text pull request');
  return [...implementation, ...specText];
}

async function authoritativeIssue(adapter: ProjectAdapter, number: number) {
  const issue = await adapter.issue(number);
  if (issue.number !== number || !issue.id)
    throw new LedgerError(`cannot verify GitHub issue #${number}`);
  return issue;
}

function adapterFor(config: Config, adapter?: ProjectAdapter, token?: string) {
  return adapter ?? new GitHubProjectAdapter(config.github, token);
}

export async function syncProject(
  root: string,
  schemas: SchemaSet,
  id: string,
  injected?: ProjectAdapter,
  token?: string,
): Promise<{ issue: number; related: number[]; pullRequests: number[] }> {
  if (!/^SPEC-\d{3}$/.test(id)) throw new LedgerError('expected SPEC-NNN', 2);
  const config = projectConfig(root, id);
  const spec = readSpec(root, schemas, id);
  const history = verify(root, id);
  const state = history.at(-1);
  if (!state || state.issue !== spec.issue) throw new LedgerError('missing verified spec state');
  const adapter = adapterFor(config, injected, token);
  await adapter.verifyIdentity();
  const issue = await authoritativeIssue(adapter, spec.issue);
  const project = await adapter.project();
  const status = config.status[state.to];
  const specValues = desired(project, config, status, 'spec');
  const sourceItem = itemFor(project, issue.id);
  const prValues: Values = { ...specValues };
  for (const feature of project.fields) {
    if (feature.name === 'Sprint' || feature.name === 'Size') {
      const current = sourceItem?.values[feature.id];
      if (current !== undefined && prValues[feature.id] === undefined)
        prValues[feature.id] = current;
    }
  }
  const milestones = config.related.length ? await adapter.milestones() : [];
  const issues = config.related.some((item) => item.issue === undefined)
    ? await adapter.issues()
    : [];
  const used = new Set([issue.number]);
  const identities = new Set<string>();
  const planned = [];
  for (const entry of config.related) {
    const milestone = unique(
      milestones.filter(
        ({ title }) =>
          title === entry.milestone ||
          (/^M\d+$/.test(entry.milestone) &&
            /^M\d+(?=$|[\s:–—-])/.exec(title)?.[0] === entry.milestone),
      ),
      `GitHub milestone "${entry.milestone}"`,
    ).number;
    const values = desired(project, config, status, entry.kind);
    const matches = issues.filter(
      (other) => other.title === entry.title && other.milestone === milestone,
    );
    const existing =
      entry.issue === undefined
        ? matches.length === 0
          ? undefined
          : unique(matches, `GitHub issue "${entry.title}"`)
        : await authoritativeIssue(adapter, entry.issue);
    const identity = JSON.stringify([entry.title, milestone]);
    if (identities.has(identity) || (existing && used.has(existing.number)))
      throw new LedgerError('ambiguous related issue declarations');
    if (existing) {
      used.add(existing.number);
      itemFor(project, existing.id);
      if (existing.milestone !== milestone)
        throw new LedgerError(`issue #${existing.number} is missing the declared milestone`);
    }
    identities.add(identity);
    planned.push({ existing, milestone, title: entry.title, values });
  }
  const prefix = `spec/${id.slice(5)}-`;
  const branches = await adapter.linkedBranches(issue.number);
  const pulls = checksPulls(await adapter.pulls('develop'), config, prefix, branches, issue.number);
  if (
    state.pr !== undefined &&
    !pulls.some((pull) => pull.number === state.pr && pull.head.startsWith(prefix))
  )
    throw new LedgerError(`cannot verify ledger-bound implementation PR #${state.pr}`);
  for (const pull of pulls) itemFor(project, pull.id);

  if (JSON.stringify(verify(root, id).at(-1)) !== JSON.stringify(state))
    throw new LedgerError('verified spec state changed during project sync, retry sync');
  await applyItem(adapter, project, issue.id, specValues);
  const related: number[] = [];
  for (const entry of planned) {
    const tracked: ProjectIssue =
      entry.existing ?? (await adapter.createIssue(entry.title, entry.milestone));
    if (
      !tracked.id ||
      (!entry.existing && tracked.title !== entry.title) ||
      tracked.milestone !== entry.milestone
    )
      throw new LedgerError('cannot verify created GitHub issue identity');
    await applyItem(adapter, project, tracked.id, entry.values);
    related.push(tracked.number);
  }
  for (const pull of pulls)
    await applyPull(
      adapter,
      project,
      pull,
      config.github.owner,
      issue.milestone,
      issue.labels,
      prValues,
    );
  return { issue: issue.number, related, pullRequests: pulls.map(({ number }) => number) };
}
