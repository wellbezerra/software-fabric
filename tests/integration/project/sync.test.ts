import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { loadSchemas } from '../../../src/contracts/index.ts';
import {
  GitHubProjectAdapter,
  type ProjectAdapter,
  type ProjectIssue,
  type ProjectSnapshot,
  syncProject,
} from '../../../src/project/index.ts';
import { createDraft } from '../../../src/workflow/draft.ts';

const schemas = loadSchemas('schemas');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'factory-project-test-'));
  roots.push(root);
  mkdirSync(join(root, 'docs/specs'), { recursive: true });
  copyFileSync('docs/specs/TEMPLATE.md', join(root, 'docs/specs/TEMPLATE.md'));
  const config = `armed: true
github:
  owner: owner
  repo: repo
  appId: 123
project:
  enabled: true
  sprint: Sprint 1
  size: Small
  related:
    SPEC-123:
      - kind: epic
        title: M2 planning
        milestone: M2
`;
  writeFileSync(join(root, 'factory.yaml'), config);
  createDraft(root, schemas, 'SPEC-123', {
    issue: 9,
    slug: 'sync',
    title: 'Sync',
    milestone: 'M2',
  });
  const ledger = join(root, 'docs/ledger/SPEC-123.jsonl');
  const records: ProjectIssue[] = [
    { number: 9, id: 'spec', title: 'Tracking issue', milestone: 1, labels: ['project'] },
  ];
  const pulls = [
    {
      number: 10,
      id: 'pr',
      head: 'spec/123-sync',
      base: 'develop',
      headRepository: 'owner/repo',
      baseRepository: 'owner/repo',
      assignees: [],
      labels: [],
      body: 'Closes #9',
      milestone: null,
    },
  ];
  const remote: ProjectSnapshot = {
    id: 'project',
    fields: [
      ['Workspace', ['software-factory']],
      ['Kind', ['spec', 'epic']],
      ['Status', ['Ready']],
      ['Sprint', ['Sprint 1']],
      ['Size', ['Small']],
    ].map(([name, options]) => ({
      id: String(name),
      name: String(name),
      type: 'select',
      options: (options as string[]).map((name) => ({ id: name, name })),
    })),
    items: [],
  };
  const writes: string[] = [];
  const adapter: ProjectAdapter = {
    async verifyIdentity() {},
    async milestones() {
      return [{ number: 1, title: 'M2' }];
    },
    async issue(number) {
      const match = records.find((issue) => issue.number === number);
      if (!match) throw new Error('fixture issue missing');
      return structuredClone(match);
    },
    async issues() {
      return structuredClone(records);
    },
    async createIssue(title, milestone) {
      writes.push('create issue');
      const issue = { number: 11, id: 'epic', title, milestone, labels: [] };
      records.push(issue);
      return structuredClone(issue);
    },
    async linkedBranches() {
      return [];
    },
    async pulls() {
      return structuredClone(pulls);
    },
    async project() {
      return structuredClone(remote);
    },
    async updatePull(number, changes) {
      writes.push('update pull');
      Object.assign(pulls.find((pull) => pull.number === number) ?? {}, changes);
    },
    async addItem(_projectId, contentId) {
      writes.push('add item');
      const id = `item-${contentId}`;
      remote.items.push({ id, contentId, values: {} });
      return id;
    },
    async setField(_projectId, id, name, value) {
      writes.push('set field');
      const item = remote.items.find((item) => item.id === id);
      if (!item) throw new Error('fixture item missing');
      item.values[name] = value;
    },
  };
  return { root, config, adapter, ledger, records, remote, pulls, writes };
}

test('rereads authoritative issue and item state after an interrupted write', async () => {
  const { root, adapter, ledger, records, remote, pulls, writes } = fixture();
  const original = readFileSync(ledger, 'utf8');
  const create = adapter.createIssue;
  adapter.createIssue = async (...args) => {
    await create(...args);
    throw new Error('lost mutation response');
  };
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'lost mutation response',
  );
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).resolves.toEqual({
    issue: 9,
    related: [11],
    pullRequests: [10],
  });
  writes.length = 0;
  await syncProject(root, schemas, 'SPEC-123', adapter);
  expect(writes).toEqual([]);
  expect(records).toHaveLength(2);
  expect(remote.items).toHaveLength(3);
  expect(remote.items.find(({ contentId }) => contentId === 'epic')?.values.Kind).toEqual({
    singleSelectOptionId: 'epic',
  });
  expect(pulls[0]).toMatchObject({ labels: ['project'], assignees: ['owner'], milestone: 1 });
  expect(readFileSync(ledger, 'utf8')).toBe(original);
});

test('refuses missing linkage and fields before mutating the remote', async () => {
  const { root, adapter, pulls, remote, writes } = fixture();
  const pull = pulls[0];
  if (!pull) throw new Error('fixture pull missing');
  pull.body = 'See #9';
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'requires Closes #9',
  );
  expect(writes).toEqual([]);
  adapter.linkedBranches = async () => [pull.head];
  remote.fields = remote.fields.filter(({ name }) => name !== 'Status');
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'missing Project #6 field Status',
  );
  expect(writes).toEqual([]);
});

test('projects the mapped status and fields for the ledger state', async () => {
  const { root, adapter, remote } = fixture();
  await syncProject(root, schemas, 'SPEC-123', adapter);
  const item = remote.items.find(({ contentId }) => contentId === 'spec');
  expect(item?.values).toEqual({
    Workspace: { singleSelectOptionId: 'software-factory' },
    Kind: { singleSelectOptionId: 'spec' },
    Status: { singleSelectOptionId: 'Ready' },
    Sprint: { singleSelectOptionId: 'Sprint 1' },
    Size: { singleSelectOptionId: 'Small' },
  });
});

test('links a spec-text PR through the development branch without closing', async () => {
  const { root, adapter, pulls, writes } = fixture();
  const pull = pulls[0];
  if (!pull) throw new Error('fixture pull missing');
  pull.head = 'spec/text-only';
  pull.body = 'Spec text only';
  adapter.linkedBranches = async () => ['spec/text-only'];
  const result = await syncProject(root, schemas, 'SPEC-123', adapter);
  expect(result.pullRequests).toEqual([10]);
  expect(writes).toContain('update pull');
  pull.body = 'Closes #9';
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'without a closing keyword',
  );
});

test('refuses ambiguous issues, milestones, options and a disarmed factory', async () => {
  const { root, adapter, records, remote, writes } = fixture();
  records.push(
    { number: 20, id: 'a', title: 'M2 planning', milestone: 1, labels: [] },
    { number: 21, id: 'b', title: 'M2 planning', milestone: 1, labels: [] },
  );
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'ambiguous GitHub issue',
  );
  records.length = 1;
  adapter.milestones = async () => [
    { number: 1, title: 'M2' },
    { number: 2, title: 'M2' },
  ];
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'ambiguous GitHub milestone',
  );
  adapter.milestones = async () => [{ number: 1, title: 'M2' }];
  const status = remote.fields.find(({ name }) => name === 'Status');
  status?.options?.push({ id: 'Ready2', name: 'Ready' });
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'ambiguous Project #6 Status option',
  );
  if (status) status.options = [];
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'missing Project #6 Status option',
  );
  expect(writes).toEqual([]);
  const file = join(root, 'factory.yaml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('armed: true', 'armed: false'));
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow('disarmed');
  expect(writes).toEqual([]);
});

test('reports insufficient project rights from the production adapter', async () => {
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    let body: unknown = {};
    if (target.endsWith('/graphql'))
      body = String(init?.body).includes('viewer {')
        ? { data: { viewer: { login: 'factory[bot]' } } }
        : { data: { repository: { owner: { projectV2: { id: 'p', viewerCanUpdate: false } } } } };
    else if (target.endsWith('/apps/factory')) body = { id: 123, slug: 'factory' };
    else if (target.includes('/installation/repositories'))
      body = { repositories: [{ full_name: 'owner/repo' }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const adapter = new GitHubProjectAdapter(
    { owner: 'owner', repo: 'repo', appId: 123 },
    't',
    fetcher,
  );
  await adapter.verifyIdentity();
  await expect(adapter.project()).rejects.toThrow('needs write access to Project #6');
});

test('sync CLI exits 2 for bad usage and 1 for refusal without leaking the token', () => {
  const { root } = fixture();
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(process.cwd(), 'scripts/factory.ts'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_APP_TOKEN: 'secret-token-value' },
    });
  const usage = run('sync');
  expect(usage.status).toBe(2);
  expect(usage.stderr).toContain('usage: factory sync SPEC-NNN');
  const file = join(root, 'factory.yaml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('armed: true', 'armed: false'));
  const refused = run('sync', 'SPEC-123');
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('disarmed');
  expect(refused.stdout + refused.stderr).not.toContain('secret-token-value');
});

test('discovers the implementation PR on any spec branch and refuses ambiguity', async () => {
  const { root, adapter, pulls } = fixture();
  const first = pulls[0];
  if (!first) throw new Error('fixture pull missing');
  first.head = 'spec/123-sync-core';
  adapter.linkedBranches = async () => ['spec/123-sync'];
  pulls.push({ ...first, number: 12, id: 'text', head: 'spec/123-sync', body: 'Spec text' });
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).resolves.toMatchObject({
    pullRequests: [10, 12],
  });
  pulls.push({ ...first, number: 13, id: 'other', head: 'spec/123-other' });
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow('ambiguous');
  pulls.pop();
  const text = pulls[1];
  if (text) text.body = 'Closes #9';
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'without a closing keyword',
  );
  if (text) text.body = 'Spec text';
  first.body = 'No link';
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).rejects.toThrow(
    'requires Closes #9',
  );
});

test('related issues inherit the spec Status from the ledger state', async () => {
  const { root, adapter, remote } = fixture();
  await syncProject(root, schemas, 'SPEC-123', adapter);
  const status = (id: string) => remote.items.find(({ contentId }) => contentId === id)?.values;
  expect(status('epic')).toMatchObject({
    Kind: { singleSelectOptionId: 'epic' },
    Status: { singleSelectOptionId: 'Ready' },
  });
  expect(status('epic')?.Status).toEqual(status('spec')?.Status);
});

// FINDING (documents current behaviour, not a desired one): an explicit `issue:` entry is
// matched by number only. Its declared title is never compared with the real GitHub title.
test('an explicit issue entry is accepted although its GitHub title differs from the declared one', async () => {
  const { root, adapter, records, remote, writes } = fixture();
  records.push({ number: 15, id: 'other', title: 'Unrelated title', milestone: 1, labels: [] });
  const file = join(root, 'factory.yaml');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '        title: M2 planning',
      '        issue: 15\n        title: M2 planning',
    ),
  );
  remote.items.push({ id: 'item-other', contentId: 'other', values: {} });
  await expect(syncProject(root, schemas, 'SPEC-123', adapter)).resolves.toEqual({
    issue: 9,
    related: [15],
    pullRequests: [10],
  });
  expect(writes).not.toContain('create issue');
  expect(records.find(({ number }) => number === 15)?.title).toBe('Unrelated title');
  expect(remote.items.find(({ contentId }) => contentId === 'other')?.values).toMatchObject({
    Kind: { singleSelectOptionId: 'epic' },
    Status: { singleSelectOptionId: 'Ready' },
  });
});
