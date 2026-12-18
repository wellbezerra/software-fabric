import { join } from 'node:path';
import { parse } from 'yaml';
import { LedgerError } from '../ledger/index.ts';
import { configText } from '../project/config.ts';
import { armed, read } from '../workflow/repository.ts';
import type { ReleaseConfig } from './types.ts';

function map(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new LedgerError(`factory.yaml: ${name} must be a mapping`);
  return value as Record<string, unknown>;
}

/** Reads factory.yaml `github` and `release`; refuses a disarmed factory. */
export function releaseConfig(root: string): ReleaseConfig {
  if (!armed(root)) throw new LedgerError('factory is disarmed');
  let doc: Record<string, unknown>;
  try {
    doc = map(parse(read(join(root, 'factory.yaml'))), 'document');
  } catch {
    throw new LedgerError('cannot load factory.yaml');
  }
  if (doc.github === undefined || doc.release === undefined)
    throw new LedgerError(
      'factory.yaml: missing github (owner, repo, appId) or release (owner, priority, milestone) configuration',
    );
  const github = map(doc.github, 'github');
  const release = map(doc.release, 'release');
  const owner = configText(github.owner, 'github.owner');
  const repo = configText(github.repo, 'github.repo');
  const appId = github.appId;
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo))
    throw new LedgerError('factory.yaml: invalid github.owner or github.repo');
  if (typeof appId !== 'number' || !Number.isSafeInteger(appId) || appId < 1)
    throw new LedgerError('factory.yaml: invalid github.appId');
  const issues = release.issues ?? [];
  if (
    !Array.isArray(issues) ||
    !issues.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0)
  )
    throw new LedgerError('factory.yaml: release.issues must be a list of issue numbers');
  const project = doc.project === undefined ? {} : map(doc.project, 'project');
  const sprint = release.sprint ?? project.sprint;
  return {
    github: { owner, repo, appId },
    owner: configText(release.owner, 'release.owner'),
    priority: configText(release.priority, 'release.priority'),
    milestone: configText(release.milestone, 'release.milestone'),
    status:
      release.status === undefined ? 'In review' : configText(release.status, 'release.status'),
    sprint: sprint === undefined ? undefined : configText(sprint, 'release.sprint'),
    issues: [...new Set(issues as number[])].sort((a, b) => a - b),
  };
}
