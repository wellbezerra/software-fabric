import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FieldValue, ProjectIssue, ProjectSnapshot } from '../../../src/project/types.ts';
import type {
  ReleaseAdapter,
  ReleasePull,
  ReleaseReview,
  SpecState,
} from '../../../src/release/types.ts';

export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repoRoot, 'scripts', 'factory.ts');
export const token = 'ghs_fixture_token_never_printed';
export const releaseOwner = 'release-owner';
export const releasePull = 7;
export const batchIssues = [22, 23, 30, 31, 32];

const repository = 'factory-owner/factory-repo';
const temps: string[] = [];

export async function cleanup(): Promise<void> {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
}

export function git(cwd: string, args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Factory Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  ).trim();
}

export function commit(root: string, subject: string): string {
  git(root, ['commit', '-q', '--allow-empty', '-m', subject]);
  return git(root, ['rev-parse', 'HEAD']);
}

export function manifestPath(version: string): string {
  return join('.factory', 'releases', `${version}.json`);
}

function config(armed: boolean): string {
  return `armed: ${armed}
github:
  owner: factory-owner
  repo: factory-repo
  appId: 1234
release:
  owner: ${releaseOwner}
  priority: P1
  milestone: M2
  status: In review
  sprint: Sprint 1
  issues: [30, 31, 32]
`;
}

export interface Fixture {
  root: string;
  /** Batch commits for v0.2.0, oldest first: SPEC-002 then SPEC-003. */
  batch: string[];
  /** Head of develop at the time of the fixture. */
  develop: string;
  /** Merge commit on main, the commit the tag must point at. */
  main: string;
  /** Mutable ledger view, keyed by spec id. */
  states: Record<string, SpecState>;
  specState: (root: string, id: string) => SpecState;
}

// A temporary repository with a v0.1.0 tag, three spec-scoped commits on develop and a merge
// commit on main. The factory config is armed unless told otherwise.
export async function armedRepo(armed = true): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'spec013-'));
  temps.push(root);
  git(root, ['init', '-q', '-b', 'develop']);
  await writeFile(join(root, 'factory.yaml'), config(armed));
  git(root, ['add', 'factory.yaml']);
  git(root, ['commit', '-q', '-m', 'chore: bootstrap repository']);
  const skeleton = commit(root, 'feat(SPEC-001): repository skeleton');
  git(root, ['tag', 'v0.1.0', skeleton]);
  const spec2 = commit(root, 'feat(SPEC-002): approval core');
  const spec3 = commit(root, 'fix(SPEC-003): sync retry');
  git(root, ['checkout', '-q', '-b', 'main']);
  const main = commit(root, 'Merge pull request #7 from factory-owner/develop');
  git(root, ['checkout', '-q', 'develop']);
  const states: Record<string, SpecState> = {
    'SPEC-001': { issue: 21, merged: true },
    'SPEC-002': { issue: 22, merged: true },
    'SPEC-003': { issue: 23, merged: true },
  };
  return {
    root,
    batch: [spec2, spec3],
    develop: spec3,
    main,
    states,
    specState: (_root, id) => {
      const state = states[id];
      if (!state) throw new Error(`unknown spec ${id}`);
      return state;
    },
  };
}

const fieldDefs: ProjectSnapshot['fields'] = [
  {
    id: 'F_STATUS',
    name: 'Status',
    type: 'select',
    options: [
      { id: 'OPT_BACKLOG', name: 'Backlog' },
      { id: 'OPT_READY', name: 'Ready' },
      { id: 'OPT_PROGRESS', name: 'In progress' },
      { id: 'OPT_REVIEW', name: 'In review' },
      { id: 'OPT_BLOCKED', name: 'Blocked' },
      { id: 'OPT_DONE', name: 'Done' },
    ],
  },
  {
    id: 'F_WORKSPACE',
    name: 'Workspace',
    type: 'select',
    options: [
      { id: 'WS_SF', name: 'software-factory' },
      { id: 'WS_OTHER', name: 'other' },
    ],
  },
  {
    id: 'F_KIND',
    name: 'Kind',
    type: 'select',
    options: ['feature', 'fix', 'decision', 'spec', 'infra'].map((name) => ({
      id: `KIND_${name}`,
      name,
    })),
  },
  {
    id: 'F_SPRINT',
    name: 'Sprint',
    type: 'select',
    options: [
      { id: 'SPR_1', name: 'Sprint 1' },
      { id: 'SPR_2', name: 'Sprint 2' },
    ],
  },
];

export function defaultIssues(): ProjectIssue[] {
  const rows: [number, string, string[]][] = [
    [21, 'SPEC-001 repository skeleton', ['v0.1.0']],
    [22, 'SPEC-002 approval core', []],
    [23, 'SPEC-003 sync retry', []],
    [24, 'SPEC-004 later spec', []],
    [30, 'Rule: release batch', []],
    [31, 'Decision: release cadence', []],
    [32, 'Epic: M2 release', []],
  ];
  return rows.map(([number, title, labels]) => ({
    number,
    id: `ISSUE_${number}`,
    title,
    milestone: 2,
    labels,
  }));
}

type Call = { method: string; args: unknown[] };

// In-memory GitHub for the release commands. It records every call and holds state.
export class FakeRelease implements ReleaseAdapter {
  readonly calls: Call[] = [];
  readonly branches = new Map<string, string>();
  readonly tags = new Map<string, string>();
  readonly pulls: ReleasePull[] = [];
  /** Issue numbers reported in the PR Development field. */
  links: number[] = [...batchIssues];
  reviewList: ReleaseReview[] = [];
  private readonly issueMap = new Map<number, ProjectIssue>();
  private readonly items: ProjectSnapshot['items'] = [];
  private nextPull = releasePull;
  private nextItem = 1;

  constructor(develop: string, issues: ProjectIssue[] = defaultIssues()) {
    this.branches.set('develop', develop);
    for (const issue of issues) this.issueMap.set(issue.number, structuredClone(issue));
  }

  private note(method: string, args: unknown[]): void {
    this.calls.push({ method, args });
  }

  count(method: string): number {
    return this.calls.filter((call) => call.method === method).length;
  }

  writes(): number {
    return this.calls.filter((call) =>
      /^(addItem|setField|updatePull|addLabel|setPullText|createPull|createTag)$/.test(call.method),
    ).length;
  }

  resetCalls(): void {
    this.calls.length = 0;
  }

  pull(number: number): ReleasePull {
    return structuredClone(this.findPull(number));
  }

  patchPull(number: number, patch: Partial<ReleasePull>): void {
    Object.assign(this.findPull(number), patch);
  }

  mergePull(number: number, mergedBy: string, mergeSha: string): void {
    this.patchPull(number, { state: 'closed', merged: true, mergedBy, mergeSha });
  }

  moveDevelop(sha: string): void {
    this.branches.set('develop', sha);
    for (const pull of this.pulls) if (pull.state === 'open') pull.headSha = sha;
  }

  labelsOf(number: number): string[] {
    const issue = this.issueMap.get(number);
    if (!issue) throw new Error(`no issue ${number}`);
    return [...issue.labels];
  }

  itemIdOf(contentId: string): string | undefined {
    return this.items.find((item) => item.contentId === contentId)?.id;
  }

  itemCount(contentId: string): number {
    return this.items.filter((item) => item.contentId === contentId).length;
  }

  fieldText(contentId: string, fieldName: string): string | undefined {
    const field = fieldDefs.find((candidate) => candidate.name === fieldName);
    const item = this.items.find((candidate) => candidate.contentId === contentId);
    const value: FieldValue | undefined = field ? item?.values[field.id] : undefined;
    if (!field || !value) return undefined;
    if ('text' in value) return value.text;
    if ('singleSelectOptionId' in value) {
      return field.options?.find((option) => option.id === value.singleSelectOptionId)?.name;
    }
    return undefined;
  }

  private findPull(number: number): ReleasePull {
    const pull = this.pulls.find((candidate) => candidate.number === number);
    if (!pull) throw new Error(`no pull ${number}`);
    return pull;
  }

  async verifyIdentity(): Promise<void> {
    this.note('verifyIdentity', []);
  }

  async milestones(): Promise<{ number: number; title: string }[]> {
    this.note('milestones', []);
    return [{ number: 2, title: 'M2' }];
  }

  async project(): Promise<ProjectSnapshot> {
    this.note('project', []);
    return { id: 'PVT_1', fields: structuredClone(fieldDefs), items: structuredClone(this.items) };
  }

  async addItem(projectId: string, contentId: string): Promise<string> {
    this.note('addItem', [projectId, contentId]);
    const existing = this.itemIdOf(contentId);
    if (existing) return existing;
    const id = `ITEM_${this.nextItem++}`;
    this.items.push({ id, contentId, values: {} });
    return id;
  }

  async setField(
    projectId: string,
    itemId: string,
    fieldId: string,
    value: FieldValue,
  ): Promise<void> {
    this.note('setField', [projectId, itemId, fieldId, value]);
    const item = this.items.find((candidate) => candidate.id === itemId);
    if (!item) throw new Error(`no item ${itemId}`);
    item.values[fieldId] = structuredClone(value);
  }

  async updatePull(
    number: number,
    changes: { assignees?: string[]; labels?: string[]; milestone?: number },
  ): Promise<void> {
    this.note('updatePull', [number, changes]);
    const pull = this.findPull(number);
    if (changes.assignees) pull.assignees = [...changes.assignees];
    if (changes.labels) pull.labels = [...changes.labels];
    if (changes.milestone !== undefined) pull.milestone = changes.milestone;
  }

  async branchHead(branch: string): Promise<string | null> {
    this.note('branchHead', [branch]);
    return this.branches.get(branch) ?? null;
  }

  async releasePulls(): Promise<ReleasePull[]> {
    this.note('releasePulls', []);
    return structuredClone(this.pulls);
  }

  async createPull(title: string, body: string): Promise<ReleasePull> {
    this.note('createPull', [title, body]);
    const headSha = this.branches.get('develop');
    if (!headSha) throw new Error('no develop branch');
    const number = this.nextPull++;
    const pull: ReleasePull = {
      number,
      id: `PR_${number}`,
      head: 'develop',
      base: 'main',
      headRepository: repository,
      baseRepository: repository,
      headSha,
      title,
      body,
      state: 'open',
      merged: false,
      mergeSha: null,
      mergedBy: null,
      assignees: [],
      labels: [],
      milestone: null,
    };
    this.pulls.push(pull);
    return structuredClone(pull);
  }

  async setPullText(number: number, text: { title: string; body: string }): Promise<void> {
    this.note('setPullText', [number, text]);
    const pull = this.findPull(number);
    pull.title = text.title;
    pull.body = text.body;
  }

  async developmentIssues(number: number): Promise<number[]> {
    this.note('developmentIssues', [number]);
    return [...this.links].sort((a, b) => a - b);
  }

  async reviews(number: number): Promise<ReleaseReview[]> {
    this.note('reviews', [number]);
    return structuredClone(this.reviewList);
  }

  async issue(number: number): Promise<ProjectIssue> {
    this.note('issue', [number]);
    const issue = this.issueMap.get(number);
    if (!issue) throw new Error(`no issue ${number}`);
    return structuredClone(issue);
  }

  async issuesLabeled(label: string): Promise<number[]> {
    this.note('issuesLabeled', [label]);
    return [...this.issueMap.values()]
      .filter((issue) => issue.labels.includes(label))
      .map((issue) => issue.number)
      .sort((a, b) => a - b);
  }

  async addLabel(number: number, label: string): Promise<void> {
    this.note('addLabel', [number, label]);
    const issue = this.issueMap.get(number);
    if (!issue) throw new Error(`no issue ${number}`);
    if (!issue.labels.includes(label)) issue.labels.push(label);
  }

  async tag(name: string): Promise<string | null> {
    this.note('tag', [name]);
    return this.tags.get(name) ?? null;
  }

  async createTag(name: string, sha: string): Promise<void> {
    this.note('createTag', [name, sha]);
    if (this.tags.has(name)) throw new Error(`tag ${name} already exists`);
    this.tags.set(name, sha);
  }
}
