---
id: SPEC-061
title: "Take the newest CI run of a head as its merge evidence"
milestone: M3
issue: 233
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-011, SPEC-018]
deferred_proofs: []
budget: default
---

# SPEC-061: Take the newest CI run of a head as its merge evidence

## Objective

When CI ran more than once on the reviewed head, merge uses the newest run and ignores the older ones, instead of refusing because `gate` and `commits` appear more than once.

## Context

Issue #233. Closing and reopening a pull request starts a new CI run on the same head. GitHub then lists one `gate` and one `commits` check per run, and merge wants exactly one of each, so it refuses even when the newest run is green. PR #229 (SPEC-048) is approved and stuck this way: runs 206 and 209 are red, run 210 is green, and GitHub itself reports the pull request as mergeable.

This accepts a red run followed by a green one on the same head. GitHub's re-run button already has that effect: it keeps the same run, and GitHub lists only the checks of its last attempt.

Issue #233 also asked that the newest run be on the current develop. This spec leaves that out, because GitHub does not report the merge commit a run tested: it shows base 89cbd07 for the three runs, but their logs show that 206 and 209 tested bfc7241. Merge never required it, and the ruleset of develop does not require an up-to-date branch.

SPEC-011 AC2 still holds, read on the current run: pending, missing, failed or untrusted CI refuses.

## Domain rules

- The CI runs of a head are the ones merge trusts today: workflow `.github/workflows/ci.yml`, event `pull_request`, the reviewed head SHA and branch, and both repositories equal to the configured one.
- The current run is the one of them with the highest `run_number`. GitHub gives each new run a higher number and keeps it on a re-run, so neither the order of a list nor any time decides.
- The checks of the other CI runs of the head are superseded: merge ignores them, green or red.
- The current run must have exactly one `gate` and one `commits` check, both `completed` with `success`. Otherwise merge refuses with today's text, `Required GitHub Actions check <name> is missing, ambiguous or unsuccessful`, for the check that fails (`gate` first). An older green run never replaces the current one.
- The whole current run must be green. When its `gate` and `commits` pass but the run is not `completed` with `success`, merge refuses with `CI run <run_number> of the reviewed head is not successful`. So a run for a pull request into main, where `branch-policy` fails, never counts for develop.
- All else is as today. A `gate` or `commits` check that belongs to no CI run of the head (another app, workflow, branch or fork) still makes merge refuse, and so do a `ci.yml` that differs from develop's and a truncated list.
- A refusal posts no `factory/merge-gate`, requests no merge and does not change the ledger.

## Acceptance criteria

### AC1: A newer green run supersedes older red ones

- Given a spec in `awaiting_merge` whose head has CI runs 206 and 209 with a red `gate` and run 210 fully green, listed in any order
- When `drive` runs
- Then it exits 0 at `merged` after one merge request for the reviewed head
- layer: integration
- proof: exit code, ledger events and transport calls

### AC2: An older green run never replaces a newer one

- Given the same spec with run 206 fully green, re-run so that its times are later than those of run 209, and run 209 with (a) a red `gate`, (b) a red `commits`, (c) a `gate` in progress, (d) both checks `cancelled`, or (e) no check yet
- When `drive` runs on each
- Then it exits 1 with the refusal that names `commits` for (b) and `gate` for the others, and nothing is posted, merged or recorded
- layer: integration
- proof: exit codes, stderr, transport calls and ledger bytes

### AC3: The whole run must be green

- Given the same spec with one CI run, 210, whose `gate` and `commits` are green, and (a) whose `branch-policy` is red and conclusion is `failure`, or (b) whose status is `in_progress`
- When `drive` runs on each
- Then it exits 1 with `CI run 210 of the reviewed head is not successful`, and nothing is posted, merged or recorded
- layer: integration
- proof: as AC2

### AC4: Checks from elsewhere still refuse

- Given the runs of AC1 and (a) a green `gate` of another app, (b) a green `gate` of GitHub Actions in a check suite of no listed run, (c) a green run 211 at the same head whose `head_branch` is another branch, or (d) a `ci.yml` at the head that differs from develop's
- When `drive` runs on each
- Then it exits 1 with the refusal that names `gate`, and nothing is posted, merged or recorded
- layer: integration
- proof: as AC2

## Contracts and interfaces

- No schema, command, flag or `DeliveryTransport` change: `requiredChecks(pr)` still resolves to `RequiredCheck[]` or rejects.
- The validator imports `GitHubDelivery` from `src/github/index.ts` without reading it: `new GitHubDelivery(root, { owner, repo, appId }, token, fetcher)`, where `fetcher` has the type of `fetch`. Its `requiredChecks(pr)` sends only these GET requests, under `https://api.github.com/repos/<owner>/<repo>`:
  - `/actions/workflows/ci.yml/runs?<query>` returns `{ total_count, workflow_runs }`. Each run has `run_number`, `status`, `conclusion`, `check_suite_id`, `head_sha`, `head_branch`, `event`, `path`, `repository.full_name`, `head_repository.full_name`, and times such as `run_started_at`.
  - `/commits/<head>/check-runs?<query>` returns `{ total_count, check_runs }`. Each check has `name`, `status`, `conclusion`, `head_sha`, `check_suite.id` (the `check_suite_id` of its run), `app` (`{ id: 15368, slug: 'github-actions' }` for CI), and times such as `completed_at`.
  - `/contents/.github/workflows/ci.yml?ref=develop` and `?ref=<head>` return `{ sha }`, 40 hex digits, equal when the files are equal.
- Test harness: the validator reads and imports `tests/acceptance/SPEC-018/support.ts`. It is acceptance code, not the implementation, so R-19 allows it. It gives an approved checkout (`approvedFixture`), fake sessions (`fakeLaunchers`), a fake GitHub that logs its calls (`recordingTransport`) and an in-process `drive`. A test gives `drive` the transport `{ ...(recordingTransport(log) as object), requiredChecks: (pr: PullRequest) => github.requiredChecks(pr) }`, where `github` is a `GitHubDelivery` with a fake `fetcher` and `PullRequest` is a type of the same module. One `drive` run goes from an approved spec to the merge step. A refused merge leaves `awaiting_merge`, so another run with the same `recordingTransport` object repeats only that step. Every criterion is testable this way; none is deferred.

## Expected files

- `docs/delivery.md`
- `src/github/**`
- `tests/unit/github/**`, `tests/integration/github/**`
- `tests/acceptance/SPEC-061/**` (validator only)

## Non-goals

- Waiting for a check that is still running (#123), and any change to `ci.yml`, the rulesets or the ledger evidence. No CI run is deleted or re-run.

## Docs impact

`docs/delivery.md`, only as a new last paragraph (PR #229 edits the middle of the file): the current run, how to run CI again on the same head, and both refusals.
