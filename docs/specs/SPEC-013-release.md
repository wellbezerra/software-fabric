---
id: SPEC-013
title: Prepare and finalize a production release
milestone: M2
issue: 16
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-011, SPEC-012]
deferred_proofs: []
budget: default
---

# SPEC-013: Prepare and finalize a production release

## Objective

Publish a versioned batch through an owner-reviewed develop to main release pull request.

## Context

M2, issue #16. ADR-0002 reserves production review for the owner.

## Domain rules

- Authenticate remote operations as the configured GitHub App installation. Keep credentials out of arguments, diagnostics and persisted output.
- Require an armed factory for writes. Use current remote identities and verified ledger evidence. Refuse ambiguous matches and never bypass branch protection.
- Reconcile partial writes by reading their authoritative state before retrying.

- Reuse the App transport and existing release planner. Record a deterministic batch manifest outside the PR body. Do not substitute body references for Development links. Require verified owner approval and owner merge. Record release using version labels on the included spec issues. Never move existing tags.

## Acceptance criteria

### AC1: Batch preparation

- Given an armed factory with a version vX.Y.Z and verified merged specs since the previous release
- When factory release prepare vX.Y.Z runs twice
- Then one develop to main PR contains the batch changelog and a stable batch manifest identifying commits and issues
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC2: Metadata

- Given a release PR and configured owner, priority, milestone and sprint
- When prepare reconciles metadata
- Then the PR has the owner assignee, release and priority labels, milestone and Project #6 Workspace, Kind, Status and Sprint
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC3: Development links

- Given a batch containing epic, spec, rule and decision issues
- When prepare verifies the PR Development field
- Then every batch issue must be linked there and missing links are reported individually for orchestrator UI linking when the API cannot create them
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC4: Owner gate

- Given an open PR, unapproved head, stale manifest, wrong base or missing Development links
- When factory release finalize vX.Y.Z runs
- Then finalization refuses without tagging or marking specs released
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC5: Finalization

- Given the owner has approved the exact release head and merged the verified PR to main
- When finalize runs
- Then the factory tags the verified merge commit and records release membership and version for precisely the manifest specs
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC6: Recovery

- Given partial finalization or an existing version tag
- When finalize is retried
- Then identical prior effects are reused once and a conflicting tag refuses without moving it
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

## Contracts and interfaces

- Dispatch the commands above through `scripts/factory.ts` to a dedicated module. Provide a production GitHub adapter and inject its transport for offline tests. Tests use temporary repositories and simulated GitHub responses.
- Exit 0 on completion, 1 on refusal and 2 on invalid usage. Send actionable diagnostics to stderr.

## Expected files

- `scripts/factory.ts`, `src/github/**`, `src/project/**`, `src/release/**`, `src/workflow/**`, `README.md`
- `tests/unit/release/**`, `tests/integration/release/**`, `tests/acceptance/SPEC-013/**` (validator only)

## Non-goals

- Automatic approval or merge into main.

## Docs impact

Document command syntax, configuration, evidence requirements and retry behavior in README.
