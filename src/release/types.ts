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

/** One spec of the release batch. */
export interface ManifestSpec {
  /** Spec identifier, `SPEC-NNN`. */
  id: string;
  /** Number of the GitHub issue the spec resolves. */
  issue: number;
  /** Full SHAs of the batch commits that mention this spec. */
  commits: string[];
}

/** The deterministic batch record kept outside the PR body. */
export interface ReleaseManifest {
  /** Release version tag, `vX.Y.Z`. */
  version: string;
  /** Previous release tag reachable from the head, or null for the first release. */
  previous: string | null;
  /** Branch the release pull request merges into. */
  base: 'main';
  /** Develop head SHA the batch was computed from. */
  head: string;
  /** Commits since `previous` up to `head`, with their subject lines. */
  commits: { sha: string; subject: string }[];
  /** Specs referenced by the batch commits, each with its issue and commits. */
  specs: ManifestSpec[];
  /** Sorted issue numbers that must appear in the PR Development field. */
  issues: number[];
  /** sha256 over the fields above. */
  digest: string;
}

/** Verified ledger state of one spec. */
export interface SpecState {
  /** Number of the spec's GitHub issue. */
  issue: number;
  /** True when the spec is merged in its verified ledger. */
  merged: boolean;
}

/** Injectable dependencies of the release functions; all optional. */
export interface ReleaseDeps {
  /** Remote operations; defaults to the GitHub adapter built from the config and token. */
  adapter?: ReleaseAdapter;
  /** GitHub token used to build the default adapter; ignored when `adapter` is given. */
  token?: string | undefined;
  /** Verified ledger reader; defaults to the ledger of `root`. */
  specState?: (root: string, id: string) => SpecState;
}

/** Result of `prepareRelease`, printed as JSON by `factory release prepare`. */
export interface PrepareResult {
  /** Release version tag, `vX.Y.Z`. */
  version: string;
  /** Number of the develop to main release pull request. */
  pull: number;
  /** True when this run created the pull request, false when it reused the open one. */
  created: boolean;
  /** Path of the manifest file, `<root>/.factory/releases/vX.Y.Z.json`, as joined onto the repository root. */
  manifest: string;
  /** sha256 digest of the manifest. */
  digest: string;
}

/** Result of `finalizeRelease`, printed as JSON by `factory release finalize`. */
export interface FinalizeResult {
  /** Release version tag name, `vX.Y.Z`. */
  version: string;
  /** Number of the merged release pull request. */
  pull: number;
  /**
   * The commit SHA the tag points to (the merge commit of the release pull request),
   * not the tag name; the tag name is `version`.
   */
  tag: string;
  /** True when this run created the tag, false when it already existed at that commit. */
  tagCreated: boolean;
  /** Issue numbers labeled with the version by this run (already labeled ones are omitted). */
  labeled: number[];
}
