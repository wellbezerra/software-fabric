import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectIssue, ProjectSnapshot } from '../../../src/project/index.ts';
import type { ReleaseAdapter, ReleasePull, ReleaseReview } from '../../../src/release/types.ts';
import { commit, git, tempRepo } from '../ci/helpers.ts';

const roots: string[] = [];
export function cleanup() {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export const issueOf: Record<string, number> = { 'SPEC-001': 11, 'SPEC-002': 12 };
export const specState = (_root: string, id: string) => ({
  issue: issueOf[id] ?? 0,
  merged: id !== 'SPEC-003',
});

export function fixture() {
  const root = tempRepo();
  roots.push(root);
  commit(root, 'chore: root');
  git(root, 'tag', 'v0.1.0');
  commit(root, 'feat(SPEC-001): first');
  const head = commit(root, 'fix(SPEC-002): second');
  writeFileSync(
    join(root, 'factory.yaml'),
    `armed: true
github:
  owner: owner
  repo: repo
  appId: 1
release:
  owner: boss
  priority: P1
  milestone: M2
  sprint: Sprint 1
  issues: [20]
`,
  );
  const state = {
    develop: head,
    pulls: [] as ReleasePull[],
    linked: [11, 12, 20],
    reviews: [] as ReleaseReview[],
    tags: new Map<string, string>(),
    labels: new Map<number, string[]>(),
    calls: [] as string[],
    remote: {
      id: 'project',
      fields: [
        ['Workspace', ['software-factory']],
        ['Kind', ['spec', 'infra']],
        ['Status', ['In review']],
        ['Sprint', ['Sprint 1']],
      ].map(([name, options]) => ({
        id: String(name),
        name: String(name),
        type: 'select' as const,
        options: (options as string[]).map((o) => ({ id: o, name: o })),
      })),
      items: [],
    } as ProjectSnapshot,
  };
  const adapter: ReleaseAdapter = {
    async verifyIdentity() {},
    async milestones() {
      return [{ number: 3, title: 'M2 - Delivery' }];
    },
    async project() {
      return structuredClone(state.remote);
    },
    async addItem(_p, contentId) {
      state.calls.push('addItem');
      state.remote.items.push({ id: `item-${contentId}`, contentId, values: {} });
      return `item-${contentId}`;
    },
    async setField(_p, itemId, fieldId, value) {
      state.calls.push('setField');
      const item = state.remote.items.find(({ id }) => id === itemId);
      if (item) item.values[fieldId] = value;
    },
    async updatePull(number, changes) {
      state.calls.push('updatePull');
      Object.assign(state.pulls.find((p) => p.number === number) ?? {}, changes);
    },
    async branchHead() {
      return state.develop;
    },
    async releasePulls() {
      return structuredClone(state.pulls);
    },
    async createPull(title, body) {
      state.calls.push('createPull');
      const pull: ReleasePull = {
        number: 50,
        id: 'pr50',
        title,
        body,
        head: 'develop',
        base: 'main',
        headSha: state.develop,
        headRepository: 'owner/repo',
        baseRepository: 'owner/repo',
        assignees: [],
        labels: [],
        milestone: null,
        state: 'open',
        merged: false,
        mergeSha: null,
        mergedBy: null,
      };
      state.pulls.push(pull);
      return structuredClone(pull);
    },
    async setPullText(number, text) {
      state.calls.push('setPullText');
      Object.assign(state.pulls.find((p) => p.number === number) ?? {}, text);
    },
    async developmentIssues() {
      return [...state.linked];
    },
    async reviews() {
      return structuredClone(state.reviews);
    },
    async issue(number): Promise<ProjectIssue> {
      return { number, id: `i${number}`, title: '', milestone: null, labels: [] };
    },
    async issuesLabeled(label) {
      return [...state.labels].filter(([, l]) => l.includes(label)).map(([n]) => n);
    },
    async addLabel(issue, label) {
      state.calls.push(`label ${issue}`);
      state.labels.set(issue, [...(state.labels.get(issue) ?? []), label]);
    },
    async tag(name) {
      return state.tags.get(name) ?? null;
    },
    async createTag(name, sha) {
      state.calls.push('createTag');
      state.tags.set(name, sha);
    },
  };
  const deps = { adapter, specState };
  return { root, state, adapter, deps, head };
}

/** The owner approves the exact head and merges it into main. */
export function ownerMerges(f: ReturnType<typeof fixture>, mergeSha = 'a'.repeat(40)) {
  const pull = f.state.pulls[0];
  if (!pull) throw new Error('no release PR');
  f.state.reviews.push({ login: 'boss', state: 'APPROVED', commit: pull.headSha });
  Object.assign(pull, { state: 'closed', merged: true, mergeSha, mergedBy: 'boss' });
}

export function cli(root: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'scripts/factory.ts'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_APP_TOKEN: 'secret-token-value' },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
