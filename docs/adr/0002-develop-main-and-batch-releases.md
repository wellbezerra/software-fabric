---
status: accepted
date: 2026-12-18
supersedes: []
---

# 0002: develop, main and batch releases

## Context

Asking the owner to approve every pull request makes the owner the bottleneck and weakens real
review. The owner's attention is best spent on what reaches production.

## Decision

- Specs land on `develop` through pull requests from `spec/NNN-slug`. The agent merges when CI, the
  validator and the PR reviewer all approve.
- `main` is production. It receives batches from `develop` by a release pull request that the
  owner reviews.
- Urgent fixes use `hotfix/*` branches, with the same review of the release into `main`.
- From M2 a GitHub App makes the owner's approval a native review, so branch protection can
  require it.

## Consequences

- The owner reviews releases, not each spec.
- `develop` may hold several finished specs before a release.
- Branch protection and CI (SPEC-004) enforce the flow on the server.
