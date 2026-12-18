---
id: SPEC-004
title: CI, rulesets for main and develop, batch release
milestone: M0
issue: 5
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-001, SPEC-003]
deferred_proofs:
  - "AC7 — orchestrator — needs the merged workflow and the live GitHub rulesets"
  - "AC8 — orchestrator — needs the first release pull request from develop to main"
budget: default
---

# SPEC-004: CI, rulesets for main and develop, batch release

## Objective

Nothing reaches `develop` or `main` without the server checking it. Every pull request runs `gate:full` and re-checks every commit with the SPEC-003 rules, so `git commit --no-verify` stops being a gap. `main` only accepts release pull requests from `develop` (or `hotfix/*`). The protection of both branches is versioned in the repository and compared with GitHub. Every merge into `main` becomes one tagged release for the whole batch.

## Context

Milestone M0, issue #5; it closes M0. Today both branches only require a pull request (provisional rulesets of 2026-12-18), with no CI. Ported from `maestri-template-ts`: `release-core.ts` (version from Conventional Commits), `protection-core.ts` (versioned ruleset compared with the live one) and the action versions pinned by SHA. Not ported: shards, CI reuse, reruns, post-merge simulation. Decisions: `develop` → `main` in batches reviewed by the owner (ADR 0002).

## Domain rules

- CI runs on every pull request into `develop` or `main` and on every push to them. Node from `.nvmrc`, `npm ci`, then the jobs below. The whole run takes at most 5 minutes.
- Job `gate`: `npm run gate:full`.
- Job `commits` (pull requests only): every commit in `base..head` passes the SPEC-003 message and file checks, on the files that commit adds or modifies, as they are in that commit. The branch rule does not apply.
- Job `branch-policy` (pull requests into `main` only): the head branch is `develop` or matches `hotfix/*`.
- `.github/rulesets/develop.json` and `main.json`: no deletion, no force push, pull request required, required checks `gate` and `commits` (plus `branch-policy` for `main`). Required approvals stay 0 until the GitHub App (SPEC-011): the owner's review of `main` is the owner's merge.
- `protection check` compares each file with the live ruleset of the same name and exits 1 on any difference, naming the ruleset and the field. `protection apply` creates or updates the live rulesets from the files. Only the owner's GitHub credentials can apply.
- Release: on a push to `main`, the version comes from all commits since the last `vX.Y.Z` tag. Any breaking change (`!` or `BREAKING CHANGE:`) bumps major, else any `feat` bumps minor, else patch. With no tag, the first release is `v0.1.0`. The notes list every `SPEC-NNN` named in those commit subjects, once each, in ascending order. A re-run on the same commit creates nothing new.
- Every script prints problems as lines and exits 0 (clean), 1 (problems) or 2 (usage).

## Acceptance criteria

### AC1: Every commit of a pull request is re-checked

- Given a temp git repo with a base commit and, on top, a valid commit, a commit whose message has an AI co-author trailer, and a commit adding a 21 KB file
- When `node scripts/ci/check-pr-commits.ts --base <base> --head <head>` runs
- Then it exits 1, naming the short SHA of each bad commit with its problem, and nothing about the valid one
- layer: integration
- proof: exit 1; two problem groups with the right short SHAs

### AC2: --no-verify commits are caught, and git-generated merges pass

- Given commits made with `--no-verify`: one with a suppression comment in a `.ts` file, one with the header `wip`; and separately a merge commit with git's default message
- When `check-pr-commits` runs on each range
- Then the first range exits 1 naming both problems, and the merge-only range exits 0
- layer: integration
- proof: exit codes 1 and 0; problem lines name the file and the header

### AC3: Only develop and hotfix branches reach main

- Given the pairs base/head: `main`/`feature/x`, `main`/`develop`, `main`/`hotfix/login`, `develop`/`spec/004-x`
- When `node scripts/ci/branch-policy.ts --base <b> --head <h>` runs for each
- Then only the first exits 1, naming the head branch
- layer: unit
- proof: exit codes 1, 0, 0, 0

### AC4: The batch version and notes come from all commits since the last tag

- Given temp repos: (a) tag `v0.1.0`, then `fix(SPEC-005): a` and `feat(SPEC-006): b`; (b) tag `v0.1.0`, then `fix: c`; (c) tag `v0.2.0`, then `feat(SPEC-007)!: d`; (d) no tag, `feat(SPEC-001): e` and `docs(SPEC-001): f`
- When `node scripts/release-plan.ts` runs in each
- Then it prints JSON with `version` `v0.2.0`, `v0.1.1`, `v1.0.0`, `v0.1.0`, and `specs` `[SPEC-005, SPEC-006]`, `[]`, `[SPEC-007]`, `[SPEC-001]`
- layer: integration
- proof: parsed JSON equals the expected values

### AC5: Protection drift is reported field by field

- Given the repo's ruleset files and a live-rulesets JSON file where `develop` lacks the `commits` check and `main` matches
- When `node scripts/protection.ts check --live <file>` runs
- Then it exits 1 with one line naming `develop` and the missing check, nothing about `main`
- And with a matching live file it exits 0
- layer: integration
- proof: exit 1 with that single line; exit 0

### AC6: The versioned rulesets hold the required rules

- Given `.github/rulesets/develop.json` and `main.json`
- When they are parsed
- Then both forbid deletion and force push, require a pull request and the checks `gate` and `commits`, and only `main` also requires `branch-policy`
- layer: unit
- proof: assertions on the parsed rules

### AC7: The server enforces it (deferred)

- Given this spec merged into `develop` and `protection apply` run with the owner's credentials
- When `protection check` runs against GitHub, and a pull request into `develop` is opened
- Then `check` exits 0, and the pull request shows `gate` and `commits` as required and green in at most 5 minutes
- layer: e2e
- proof: command output and the pull request checks, recorded in the PR of this spec

### AC8: The first release (deferred)

- Given the first release pull request from `develop` to `main`, merged by the owner
- When the release workflow runs
- Then tag `v0.1.0` and its GitHub Release exist, with notes listing SPEC-001 to SPEC-004
- layer: e2e
- proof: `gh release view v0.1.0`, recorded on issue #5

## Contracts and interfaces

- `.github/workflows/ci.yml` (jobs `gate`, `commits`, `branch-policy`), `.github/workflows/release.yml` (push to `main`; `contents: write`; tag and release with `gh`). Actions pinned by full SHA.
- `scripts/ci/check-pr-commits.ts`, `scripts/ci/branch-policy.ts`, `scripts/release-plan.ts` (JSON `{ version, previous, bump, specs }`), `scripts/protection.ts check|apply [--live <file>]`.
- Pure logic in `src/ci/`, `src/release/`, `src/protection/`; `src/hooks/` reused.
- `AGENTS.md`: R-07 → ``check: `scripts/protection.ts` ``.

## Expected files

- `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/rulesets/develop.json`, `.github/rulesets/main.json`
- `scripts/ci/**`, `scripts/release-plan.ts`, `scripts/protection.ts`
- `src/ci/**`, `src/release/**`, `src/protection/**`
- `package.json` (scripts only), `AGENTS.md` (R-07 only), `README.md`
- `tests/unit/{ci,release,protection}/**`, `tests/integration/{ci,release,protection}/**`, `tests/acceptance/SPEC-004/**`
- Coupled tests checked: the SPEC-001 and SPEC-002 fixtures copy all of `src/` and `scripts/`; no change expected.

## Non-goals

- The `factory release` command that opens the release pull request (SPEC-013): until then the owner opens it.
- Required approvals on `main` (SPEC-011), coverage (SPEC-022), CI for private repositories.

## Docs impact

README "CI and releases": the jobs, the rulesets, how to open a release and what the release workflow does.
