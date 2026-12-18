import type { ProjectAdapter, ProjectIssue, ProjectPull } from '../project/index.ts';

/** A develop pull request as read from the authoritative remote. */
export interface ReleasePull extends ProjectPull {
  title: string;
  headSha: string;
  state: 'open' | 'closed';
  merged: boolean;
  mergeSha: string | null;
  mergedBy: string | null;
}

export interface ReleaseReview {
  login: string;
  /** GitHub review state: APPROVED, CHANGES_REQUESTED, DISMISSED, COMMENTED. */
  state: string;
  /** The commit the review was submitted against. */
  commit: string;
}

/** Remote operations of `factory release`. Inject a fake for offline tests. */
export interface ReleaseAdapter
  extends Pick<
    ProjectAdapter,
    'verifyIdentity' | 'milestones' | 'project' | 'addItem' | 'setField' | 'updatePull'
  > {
  /** Head SHA of a branch, or null when it does not exist. */
  branchHead(branch: string): Promise<string | null>;
  /** Every pull request whose head is develop, in any state and with any base. */
  releasePulls(): Promise<ReleasePull[]>;
  /** Creates the develop to main pull request. */
  createPull(title: string, body: string): Promise<ReleasePull>;
  setPullText(number: number, text: { title: string; body: string }): Promise<void>;
  /** Issue numbers in the PR Development field (closingIssuesReferences). */
  developmentIssues(number: number): Promise<number[]>;
  reviews(number: number): Promise<ReleaseReview[]>;
  issue(number: number): Promise<ProjectIssue>;
  /** Numbers of the issues carrying a label. */
  issuesLabeled(label: string): Promise<number[]>;
  addLabel(issue: number, label: string): Promise<void>;
  /** Commit SHA a tag points at, or null when the tag does not exist. */
  tag(name: string): Promise<string | null>;
  createTag(name: string, sha: string): Promise<void>;
}

export interface ReleaseConfig {
  github: { owner: string; repo: string; appId: number };
  /** Login of the owner: assignee, reviewer and merger of the release PR. */
  owner: string;
  /** Priority label name. */
  priority: string;
  /** Milestone title (or an `M<n>` prefix of one). */
  milestone: string;
  /** Project #6 Status option of the release PR. */
  status: string;
  sprint: string | undefined;
  /** Extra batch issues (rules, decisions) that must be linked in Development. */
  issues: number[];
}

export interface ManifestSpec {
  id: string;
  issue: number;
  commits: string[];
}

/** The deterministic batch record kept outside the PR body. */
export interface ReleaseManifest {
  version: string;
  previous: string | null;
  base: 'main';
  head: string;
  commits: { sha: string; subject: string }[];
  specs: ManifestSpec[];
  /** Sorted issue numbers that must appear in the PR Development field. */
  issues: number[];
  /** sha256 over the fields above. */
  digest: string;
}

export interface SpecState {
  issue: number;
  merged: boolean;
}

export interface ReleaseDeps {
  adapter?: ReleaseAdapter;
  token?: string | undefined;
  /** Verified ledger reader; defaults to the ledger of `root`. */
  specState?: (root: string, id: string) => SpecState;
}

export interface PrepareResult {
  version: string;
  pull: number;
  created: boolean;
  manifest: string;
  digest: string;
}

export interface FinalizeResult {
  version: string;
  pull: number;
  tag: string;
  tagCreated: boolean;
  labeled: number[];
}
