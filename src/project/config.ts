import { join } from 'node:path';
import { parse } from 'yaml';
import { LedgerError, type LedgerState } from '../ledger/index.ts';
import { armed, read } from '../workflow/repository.ts';

const defaults: Record<LedgerState, string> = {
  draft: 'Ready',
  approved: 'In progress',
  implementing: 'In progress',
  validating: 'In review',
  reviewing: 'In review',
  awaiting_merge: 'In review',
  blocked: 'Blocked',
  merged: 'Done',
};

function object(value: unknown, name = 'factory.yaml'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new LedgerError(`factory.yaml: ${name} must be a mapping`);
  return value as Record<string, unknown>;
}

export function configText(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim())
    throw new LedgerError(`factory.yaml: missing or invalid ${name}`);
  return value;
}

function load(root: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = parse(read(join(root, 'factory.yaml')));
  } catch {
    throw new LedgerError('cannot load factory.yaml');
  }
  return object(parsed, 'document');
}

export function projectEnabled(root: string): boolean {
  const project = load(root).project;
  if (project === undefined) return false;
  const enabled = object(project, 'project').enabled;
  if (enabled !== undefined && typeof enabled !== 'boolean')
    throw new LedgerError('factory.yaml: project.enabled must be a boolean');
  return enabled === true;
}

interface Related {
  kind: 'task' | 'decision' | 'epic';
  title: string;
  milestone: string;
  issue?: number;
}

function relatedEntry(value: unknown): Related {
  const { kind, title, milestone, issue } = object(value, 'related issue entry');
  if (kind !== 'task' && kind !== 'decision' && kind !== 'epic')
    throw new LedgerError('factory.yaml: related issue kind must be task, decision or epic');
  if (
    issue !== undefined &&
    (typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1)
  )
    throw new LedgerError('factory.yaml: related issue must be a positive issue number');
  return {
    kind,
    title: configText(title, 'related issue title'),
    milestone: configText(milestone, 'related issue milestone'),
    ...(issue === undefined ? {} : { issue }),
  };
}

export function projectConfig(root: string, spec?: string) {
  if (!armed(root)) throw new LedgerError('factory is disarmed');
  if (!projectEnabled(root))
    throw new LedgerError('enable project sync with project.enabled: true');
  const doc = load(root);
  const raw = object(doc.project, 'project');
  if (doc.github === undefined)
    throw new LedgerError(
      'factory.yaml: missing github configuration (github.owner, github.repo, github.appId)',
    );
  const github = object(doc.github, 'github');
  const owner = configText(github.owner, 'github.owner');
  const repo = configText(github.repo, 'github.repo');
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo))
    throw new LedgerError('factory.yaml: invalid github.owner or github.repo');
  const { appId } = github;
  if (typeof appId !== 'number' || !Number.isSafeInteger(appId) || appId < 1)
    throw new LedgerError('factory.yaml: invalid github.appId');
  const status = { ...defaults };
  for (const [state, option] of Object.entries(object(raw.status ?? {}, 'project.status'))) {
    if (!Object.hasOwn(defaults, state)) throw new LedgerError('unknown project.status state');
    status[state as LedgerState] = configText(option, 'project.status option');
  }
  const related = spec ? (object(raw.related ?? {}, 'project.related')[spec] ?? []) : [];
  if (!Array.isArray(related)) throw new LedgerError('project.related spec entry must be a list');
  return {
    github: { owner, repo, appId },
    status,
    sprint: raw.sprint === undefined ? undefined : configText(raw.sprint, 'project.sprint'),
    size: raw.size === undefined ? undefined : configText(raw.size, 'project.size'),
    related: related.map(relatedEntry),
  };
}
