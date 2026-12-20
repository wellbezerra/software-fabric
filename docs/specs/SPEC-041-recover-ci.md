---
id: SPEC-041
title: "Recover a failed CI gate after PR approval"
milestone: M4
issue: 168
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-011, SPEC-018, SPEC-029, SPEC-033]
deferred_proofs: []
budget: default
---

# SPEC-041: Recover a failed CI gate after PR approval

## Objective

Let the factory recover a test defect discovered by required CI after independent PR approval, while requiring new validation and review before merge.

## Context

M4, #168. SPEC-040 reached awaiting_merge on PR #166 before GitHub Actions reported five acceptance timeouts (#167). A new commit would invalidate the approved SHA. The recovery must work on existing worktrees and ledgers without rebasing the approved branch or copying factory code into it.

## Domain rules

- Only explicit drive --recover test may reopen awaiting_merge. Use the trusted App and existing delivery checks to verify the open PR, repository, branches, approved HEAD, approved scope, clean checkout and independent review. Require a single trusted completed GitHub Actions gate failure for this SHA on the current PR. The commits check must have succeeded.
- Record a factory-owned awaiting_merge to blocked transition with failure test under the ledger lock, bound to the verified tip, PR and SHA. Retain all prior events and costs. Sync the Project and use normal blocked test recovery. A crash or retry cannot create duplicate transitions or reuse the old review.
- Keep validator isolation, model independence, budget, round limit, first-run full gate, publication, fresh independent approval, required CI and merge verification. Only the validator may change acceptance tests. A rejected preflight has no side effects.

## Acceptance criteria

### AC1: Reopen only with matching evidence

- Given an armed spec in awaiting_merge after round one with an open approved PR, a successful commits check and a failed trusted gate
- When drive runs with --recover test
- Then it appends one verified test block before assigning a blind validator restricted to the spec's acceptance path
- layer: integration
- proof: assert event order, PR and SHA binding, original ledger prefix and validator packet with fake transport and launchers

### AC2: Refuse unsafe or stale recovery

- Given a missing, pending, ambiguous, untrusted, cancelled or successful gate, failed commits, wrong PR or SHA, changed spec, dirty checkout or changed tip
- When recovery is requested
- Then the factory refuses without appending, starting a session, pushing or merging
- layer: integration
- proof: exercise each condition separately and compare history and transport calls

### AC3: Require fresh delivery evidence

- Given a validator correction on a new commit after recovery
- When the validator passes and the full gate succeeds on its first run
- Then drive republishes to the same PR and requires fresh independent approval and successful required CI on the new SHA before merging into develop
- layer: integration
- proof: verify the new round, gate and review evidence, refusal of stale evidence and verified final merge with fake GitHub

### AC4: Preserve recovery limits

- Given a recovery that would exceed the round or budget limit, reuse a forbidden model or change product code
- When drive attempts recovery
- Then the existing limits apply, prior spend is retained and no invalid delivery reaches merge
- layer: integration
- proof: assert refusal, costs, role restrictions and absence of merge for each case

### AC5: Resume safely

- Given a stop immediately after recording the test block in an existing checkout
- When drive resumes with --recover test
- Then it continues ordinary blocked recovery from that tip exactly once without editing previous records or requiring factory changes on the spec branch
- layer: integration
- proof: run the updated driver against an older checkout and verify the history, sync and session counts

### AC6: Preserve ordinary behavior

- Given an awaiting_merge spec without explicit test recovery or with implementation recovery requested
- When drive runs
- Then ordinary drive retains its merge checks and implementation recovery is refused without reopening
- layer: integration
- proof: assert exits and unchanged history on refusal and retain coverage of normal successful merge

## Contracts and interfaces

- Extend node scripts/factory.ts drive SPEC-NNN --recover test. Keep next restricted to existing recovery states. Preserve compatibility with all historical ledger events.
- Use injected transports and launchers for offline tests. Each acceptance case must fit the 10 second limit.

## Expected files

- `docs/specs/SPEC-041-recover-ci.md`, `docs/drive.md`, `docs/workflow.md`, `scripts/factory.ts`
- `src/drive/**`, `src/workflow/**`, `src/github/**`, `src/ledger/**`, `schemas/ledger-event.v1.json`
- `tests/unit/**`, `tests/integration/**`, `tests/acceptance/SPEC-041/**` (validator only)

## Non-goals

- Automatic retries, implementation recovery from awaiting_merge, changes to timeout or cost limits, changes to other specs' tests, and bypassing CI or owner approval.

## Docs impact

Document eligibility, the recovery command, resume behavior and the need for fresh CI and independent review in docs/drive.md and docs/workflow.md.
