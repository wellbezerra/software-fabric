import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchemas, type SchemaSet } from '../../../src/contracts/index.ts';
import { transition } from '../../../src/ledger/index.ts';
import type {
  FieldValue,
  ProjectAdapter,
  ProjectIssue,
  ProjectPull,
  ProjectSnapshot,
} from '../../../src/project/types.ts';

export const spec = 'SPEC-012';
export const specIssue = 15;
export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
export const factoryScript = join(repoRoot, 'scripts', 'factory.ts');
export const headBranch = 'spec/012-sync-core';
export const implementationPr = 50;
export const mergeSha = 'b'.repeat(40);

export const statusOptions = {
  Ready: 'OPT_READY',
  'In progress': 'OPT_PROGRESS',
  'In review': 'OPT_REVIEW',
  Blocked: 'OPT_BLOCKED',
  Done: 'OPT_DONE',
  Todo: 'OPT_TODO',
} as const;

type Call = { method: string; args: unknown[] };
type Injected = { method: string; phase: 'before' | 'after'; error: Error; times: number };

export interface FakeSeed {
  issues?: ProjectIssue[];
  milestones?: { number: number; title: string }[];
  pulls?: ProjectPull[];
  linked?: Record<number, string[]>;
  statusOptions?: Record<string, string>;
  removeStatus?: string[];
  duplicateStatus?: string;
  extraFields?: ProjectSnapshot['fields'];
  items?: ProjectSnapshot['items'];
}

// In-memory GitHub Project #6 and repository. It records every write call and holds state.
export class FakeProject implements ProjectAdapter {
  readonly calls: Call[] = [];
  private injected: Injected[] = [];
  private identityError: Error | null = null;
  private issueList: ProjectIssue[];
  private milestoneList: { number: number; title: string }[];
  private pullList: ProjectPull[];
  private linkedList: Record<number, string[]>;
  private fieldList: ProjectSnapshot['fields'];
  private itemList: ProjectSnapshot['items'];
  private nextIssue = 100;
  private nextItem = 1;

  constructor(seed: FakeSeed = {}) {
    this.issueList = seed.issues ?? [defaultSpecIssue()];
    this.milestoneList = seed.milestones ?? [{ number: 2, title: 'M2' }];
    this.pullList = seed.pulls ?? [];
    this.linkedList = seed.linked ?? {};
    const options = seed.statusOptions ?? {};
    const statusNames: Record<string, string> = { ...statusOptions, ...options };
    for (const name of seed.removeStatus ?? []) delete statusNames[name];
    const statusList = Object.entries(statusNames).map(([name, id]) => ({ id, name }));
    if (seed.duplicateStatus) statusList.push({ id: 'OPT_DUP', name: seed.duplicateStatus });
    this.fieldList = [
      {
        id: 'F_STATUS',
        name: 'Status',
        type: 'select',
        options: statusList,
      },
      { id: 'F_WORKSPACE', name: 'Workspace', type: 'text' },
      {
        id: 'F_KIND',
        name: 'Kind',
        type: 'select',
        options: ['feature', 'fix', 'decision', 'spec', 'infra', 'task', 'epic'].map((name) => ({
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
      {
        id: 'F_SIZE',
        name: 'Size',
        type: 'select',
        options: ['Small', 'Medium', 'Large'].map((name) => ({ id: `SIZE_${name}`, name })),
      },
      ...(seed.extraFields ?? []),
    ];
    this.itemList = seed.items ?? [];
  }

  // Makes the next matching call throw. phase 'after' applies the write first, which simulates
  // a partially applied update whose response was lost.
  inject(method: string, error: Error, phase: 'before' | 'after' = 'before', times = 1): void {
    this.injected.push({ method, phase, error, times });
  }

  failIdentity(error: Error): void {
    this.identityError = error;
  }

  writes(): Call[] {
    return this.calls.filter((call) =>
      /^(createIssue|addItem|setField|updatePull)$/.test(call.method),
    );
  }

  issuesNow(): ProjectIssue[] {
    return structuredClone(this.issueList);
  }

  itemsNow(): ProjectSnapshot['items'] {
    return structuredClone(this.itemList);
  }

  pullNow(number: number): ProjectPull {
    const pull = this.pullList.find((candidate) => candidate.number === number);
    if (!pull) throw new Error(`no pull ${number}`);
    return structuredClone(pull);
  }

  itemFor(contentId: string) {
    return this.itemList.filter((item) => item.contentId === contentId);
  }

  statusOf(contentId: string): string | null {
    const [item] = this.itemFor(contentId);
    const value = item?.values.F_STATUS as FieldValue | undefined;
    if (!value || !('singleSelectOptionId' in value)) return null;
    const field = this.fieldList.find((candidate) => candidate.id === 'F_STATUS');
    return field?.options?.find((option) => option.id === value.singleSelectOptionId)?.name ?? null;
  }

  fieldValue(contentId: string, fieldId: string): FieldValue | undefined {
    return this.itemFor(contentId)[0]?.values[fieldId];
  }

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args: structuredClone(args) });
  }

  private maybeFail(method: string, phase: 'before' | 'after'): void {
    const hit = this.injected.find(
      (entry) => entry.method === method && entry.phase === phase && entry.times > 0,
    );
    if (!hit) return;
    hit.times -= 1;
    throw hit.error;
  }

  async verifyIdentity(): Promise<void> {
    this.record('verifyIdentity', []);
    if (this.identityError) throw this.identityError;
  }

  async milestones() {
    this.record('milestones', []);
    return structuredClone(this.milestoneList);
  }

  async issue(number: number): Promise<ProjectIssue> {
    this.record('issue', [number]);
    const found = this.issueList.find((candidate) => candidate.number === number);
    if (!found) throw new Error(`issue #${number} not found`);
    return structuredClone(found);
  }

  async issues(): Promise<ProjectIssue[]> {
    this.record('issues', []);
    return structuredClone(this.issueList);
  }

  async createIssue(title: string, milestone: number): Promise<ProjectIssue> {
    this.record('createIssue', [title, milestone]);
    this.maybeFail('createIssue', 'before');
    const number = this.nextIssue;
    this.nextIssue += 1;
    const created: ProjectIssue = {
      number,
      id: `I_${number}`,
      title,
      milestone,
      labels: [],
    };
    this.issueList = [...this.issueList, created];
    this.maybeFail('createIssue', 'after');
    return structuredClone(created);
  }

  async linkedBranches(issueNumber: number): Promise<string[]> {
    this.record('linkedBranches', [issueNumber]);
    return [...(this.linkedList[issueNumber] ?? [])];
  }

  async pulls(base: 'develop' | 'main', heads?: string[]): Promise<ProjectPull[]> {
    this.record('pulls', [base, heads]);
    return structuredClone(
      this.pullList.filter(
        (pull) => pull.base === base && (heads === undefined || heads.includes(pull.head)),
      ),
    );
  }

  async project(): Promise<ProjectSnapshot> {
    this.record('project', []);
    return structuredClone({ id: 'PVT_6', fields: this.fieldList, items: this.itemList });
  }

  async updatePull(
    number: number,
    changes: { assignees?: string[]; labels?: string[]; milestone?: number },
  ): Promise<void> {
    this.record('updatePull', [number, changes]);
    this.maybeFail('updatePull', 'before');
    this.pullList = this.pullList.map((pull) =>
      pull.number === number
        ? {
            ...pull,
            assignees: changes.assignees ?? pull.assignees,
            labels: changes.labels ?? pull.labels,
            milestone: changes.milestone ?? pull.milestone,
          }
        : pull,
    );
    this.maybeFail('updatePull', 'after');
  }

  async addItem(projectId: string, contentId: string): Promise<string> {
    this.record('addItem', [projectId, contentId]);
    this.maybeFail('addItem', 'before');
    const id = `PVTI_${this.nextItem}`;
    this.nextItem += 1;
    this.itemList = [...this.itemList, { id, contentId, values: {} }];
    this.maybeFail('addItem', 'after');
    return id;
  }

  async setField(
    projectId: string,
    itemId: string,
    fieldId: string,
    value: FieldValue,
  ): Promise<void> {
    this.record('setField', [projectId, itemId, fieldId, value]);
    this.maybeFail('setField', 'before');
    this.itemList = this.itemList.map((item) =>
      item.id === itemId ? { ...item, values: { ...item.values, [fieldId]: value } } : item,
    );
    this.maybeFail('setField', 'after');
  }
}

export function defaultSpecIssue(): ProjectIssue {
  return {
    number: specIssue,
    id: `I_${specIssue}`,
    title: 'Synchronize factory work with Project 6',
    milestone: 2,
    labels: ['M2'],
  };
}

export function pullFor(overrides: Partial<ProjectPull> = {}): ProjectPull {
  return {
    number: implementationPr,
    id: `PR_${implementationPr}`,
    head: headBranch,
    base: 'develop',
    headRepository: 'factory-owner/factory-repo',
    baseRepository: 'factory-owner/factory-repo',
    body: `Implementation of ${spec}\n\nCloses #${specIssue}`,
    assignees: [],
    labels: [],
    milestone: null,
    ...overrides,
  };
}

export interface Fixture {
  root: string;
  schemas: SchemaSet;
  fake: FakeProject;
  head(): string;
  ledgerLines(): Promise<string[]>;
  ledgerEvents(): Promise<Array<{ to: string }>>;
  cleanup(): Promise<void>;
}

const roots: string[] = [];

export async function cleanupRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

// Builds a temporary repository holding the real SPEC-012 text, a factory.yaml with the given
// armed flag and project block, and gate scripts for ledger transitions.
export async function fixture(
  options: { armed?: boolean; projectYaml?: string; fullExit?: number; github?: boolean } = {},
): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'factory-spec012-'));
  roots.push(root);
  await mkdir(join(root, 'docs', 'specs'), { recursive: true });
  const specText = await readFile(join(repoRoot, 'docs', 'specs', 'SPEC-012-project-sync.md'));
  await writeFile(join(root, 'docs', 'specs', 'SPEC-012-project-sync.md'), specText);
  const armed = options.armed ?? true;
  const github = options.github ?? true;
  const yaml = [
    `armed: ${armed}`,
    options.projectYaml ?? projectBlock(),
    github ? githubBlock() : '',
  ]
    .filter(Boolean)
    .join('\n');
  await writeFile(join(root, 'factory.yaml'), `${yaml}\n`);
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'acceptance-fixture',
      scripts: {
        'gate:fast': 'node -e "process.exit(0)"',
        'gate:full': `node -e "process.exit(${options.fullExit ?? 0})"`,
      },
    }),
  );
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.test');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'remote', 'add', 'origin', `https://github.com/${githubOwner}/${githubRepo}.git`);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'test: initialize SPEC-012 fixture');
  const schemas = loadSchemas(join(repoRoot, 'schemas'));
  return {
    root,
    schemas,
    fake: new FakeProject(),
    head: () => git(root, 'rev-parse', 'HEAD'),
    ledgerLines: async () =>
      (await readFile(ledgerPath(root), 'utf8')).trimEnd().split('\n').filter(Boolean),
    ledgerEvents: async () =>
      (await readFile(ledgerPath(root), 'utf8'))
        .trimEnd()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { to: string }),
    cleanup: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

export function projectBlock(extra = ''): string {
  return ['project:', '  enabled: true', '  sprint: Sprint 1', '  size: Small', extra]
    .filter(Boolean)
    .join('\n');
}

// The GitHub App settings the README requires for synchronization. The owner and repo match the
// fake adapter's repository and the fixture's origin remote.
export const githubOwner = 'factory-owner';
export const githubRepo = 'factory-repo';

export function githubBlock(): string {
  return ['github:', `  owner: ${githubOwner}`, `  repo: ${githubRepo}`, '  appId: 123456'].join(
    '\n',
  );
}

export function ledgerPath(root: string): string {
  return join(root, 'docs', 'ledger', `${spec}.jsonl`);
}

export const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function req(prev: string | null, to: string, extra: object = {}) {
  return { spec, issue: specIssue, prev, to, ...extra };
}

async function lastSha(root: string): Promise<string | null> {
  const lines = await readFile(ledgerPath(root), 'utf8').catch(() => '');
  const trimmed = lines.trimEnd();
  if (!trimmed) return null;
  return sha(trimmed.split('\n').at(-1) ?? '');
}

// Performs one real ledger transition from the current tip.
export async function transitionTo(root: string, to: string, extra: object = {}): Promise<void> {
  const prev = await lastSha(root);
  transition(root, req(prev, to, extra) as Parameters<typeof transition>[1]);
}

type Target =
  | 'draft'
  | 'approved'
  | 'implementing'
  | 'validating'
  | 'blocked'
  | 'reviewing'
  | 'awaiting_merge'
  | 'merged';

// Drives the real ledger through its transitions until the target state, using the same
// evidence shapes the ledger acceptance suite uses.
export async function reach(root: string, target: Target): Promise<void> {
  const step = (to: string, extra: object = {}) => transitionTo(root, to, extra);
  const current = git(root, 'rev-parse', 'HEAD');
  await step('draft');
  if (target === 'draft') return;
  await step('approved', { internal: true });
  if (target === 'approved') return;
  await step('implementing');
  if (target === 'implementing') return;
  await step('validating', {
    result: {
      schema: 'result.v1',
      spec,
      role: 'implementer',
      model: 'impl',
      tool: 'test',
      head_sha: current,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 1,
      status: 'READY',
      files: ['src/project/index.ts'],
      gates: [{ name: 'gate:fast', status: 'pass' }],
      deviations: [],
    },
    validatorAssignment: 'validator-1',
  });
  if (target === 'validating') return;
  if (target === 'blocked') {
    await step('reviewing', { failure: 'implementation' });
    return;
  }
  await step('reviewing', {
    result: {
      schema: 'result.v1',
      spec,
      role: 'validator',
      model: 'validator',
      tool: 'test',
      head_sha: current,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 8,
      verdict: 'VALIDATED',
      criteria: Array.from({ length: 6 }, (_, i) => ({
        id: `AC${i + 1}`,
        status: 'pass',
        duration_ms: 1,
      })),
    },
    round: 1,
  });
  if (target === 'reviewing') return;
  await step('awaiting_merge', {
    result: {
      schema: 'result.v1',
      spec,
      role: 'pr-reviewer',
      model: 'reviewer',
      tool: 'test',
      head_sha: current,
      started_at: '2026-01-01T00:00:00Z',
      duration_ms: 1,
      verdict: 'APPROVED',
      findings: [],
      pr: implementationPr,
    },
  });
  if (target === 'awaiting_merge') return;
  await step('merged', {
    internal: true,
    delivery: { pr: implementationPr, sha: current, mergeSha },
  });
}

export function runCli(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [factoryScript, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}
