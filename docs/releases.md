# CI and releases

Every pull request into, and every push to, `develop` or `main` runs `.github/workflows/ci.yml`:

- `gate`: `npm ci` and `npm run gate:full`.
- `commits` (pull requests only): `scripts/ci/check-pr-commits.ts` re-checks every commit of the pull
  request with the commit hook rules, so `--no-verify` cannot skip them. It takes `--target <branch>` (the pull request base);
  with `main`, a release pull request, only the protected-suite rule is skipped.
  Published commits that cannot be rewritten are listed in `scripts/ci/commit-exceptions.json`
  (`sha`, `reason`, `issue`); the check skips exactly those SHAs and prints
  `skipped <sha>: <reason> (#<issue>)` to stderr. A malformed file exits 2.
- `branch-policy` (pull requests into `main` only): the head must be `develop` or `hotfix/*`.

Both branches are protected by `.github/rulesets/develop.json` and `main.json`: no deletion, no
force push, a pull request, and the checks above. `npm run protection:check` exits 1 when GitHub
differs; `npm run protection:apply` updates the live rulesets (owner credentials only).

To release, the owner opens a pull request from `develop` into `main` and merges it. The release
workflow then runs `npm run release:plan`: the version comes from all commits since the last `vX.Y.Z`
tag (breaking change: major, `feat`: minor, else patch; the first release is `v0.1.0`). It creates
the tag and the GitHub Release with the `SPEC-NNN` list and the compare link. A re-run on a commit
that already has a release tag creates nothing.

### Owner-reviewed releases

`factory release prepare vX.Y.Z` and `factory release finalize vX.Y.Z` (exit 0 on completion, 1 on
refusal, 2 on usage error; diagnostics on stderr, a JSON result on stdout). The factory must be armed
(`armed: true`) and `GITHUB_APP_TOKEN` must be provided by the launcher; it is never printed. The
factory never approves and never merges into `main`: the owner approves the exact head and merges.

Configuration in `factory.yaml`, besides `github.owner`, `github.repo` and `github.appId`:

```yaml
release:
  owner: <login> # assignee, approver and merger of the release PR
  priority: <label> # priority label next to `release`
  milestone: M2 # milestone title, or an `M<n>` prefix of one
  status: In review # Project #6 Status (default "In review")
  sprint: Sprint 1 # Project #6 Sprint (defaults to project.sprint)
  issues: [20, 21] # extra batch issues (rules, decisions) to link
```

`prepare` (idempotent): reads the develop head, takes the commits since the previous `vX.Y.Z` tag
reachable from it, requires every `SPEC-NNN` in them to be merged in its verified ledger, and writes
the batch manifest `.factory/releases/vX.Y.Z.json` (commits, specs with issues, sorted batch issues,
sha256 digest; byte-stable for the same head). It then creates or reuses the single open develop to main PR titled `Release vX.Y.Z` (body: the changelog) and reconciles
the owner assignee, the `release` and priority labels, the milestone and the Project #6 Workspace,
Kind (`infra`), Status and Sprint. Last, every batch issue must be in the PR Development field
(`closingIssuesReferences`; body references do not count). Each missing link is reported on its own
line and prepare exits 1.

`finalize` refuses (exit 1, no tag, no label) while the PR is open, its base is not `main`, the manifest
is stale (head moved or the recomputed batch differs), the owner has no approving review on the exact
head, the PR was not merged by the owner, or Development links are missing. Otherwise it tags the
merge commit `vX.Y.Z` and adds the label `vX.Y.Z` to exactly the manifest spec issues.

Retry: finalize rereads the remote and reuses a tag at the merge commit and present labels. A tag at
another commit, or an issue outside the manifest carrying the version label, refuses. Re-running prepare
reuses the open PR and manifest and writes only what differs.

Code: `prepareRelease`, `finalizeRelease`, `releaseCommand` in `src/release/command.ts`, with an injected
`ReleaseAdapter` (`src/release/types.ts`).

Results: `prepare` prints `{version, pull, created, manifest, digest}`; `finalize` prints
`{version, pull, tag, tagCreated, labeled}` (`tag` is the commit SHA, `labeled` the issues labeled by that run).
