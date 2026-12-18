---
id: SPEC-011
title: GitHub App delivery into develop
milestone: M2
issue: 14
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-009, SPEC-010]
deferred_proofs: []
budget: default
---

# SPEC-011: GitHub App delivery into develop

## Objective

Deliver an approved implementation through a GitHub App pull request into develop.

## Context

M2, issue #14. ADR-0002 reserves production review for the owner.

## Domain rules

- Authenticate remote operations as the configured GitHub App installation. Keep credentials out of arguments, diagnostics and persisted output.
- Require an armed factory for writes. Use current remote identities and verified ledger evidence. Refuse ambiguous matches and never bypass branch protection.
- Reconcile partial writes by reading their authoritative state before retrying.

- Use factory.yaml github.owner and github.repo and a short-lived App installation token supplied by the trusted launcher in GITHUB_APP_TOKEN. Verify the App identity against github.appId. Required GitHub Actions checks are gate and commits. Bind the PR number from the independent reviewer result to the ledger. Export a transport-independent publish/merge policy for offline tests. Keep main owner review protection intact.

## Acceptance criteria

### AC1: Publication

- Given an armed approved spec with a validated local branch
- When factory publish SPEC-NNN runs twice
- Then the App pushes without force and reuses one spec/NNN-slug to develop PR containing Closes #N
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC2: Gate evidence

- Given a PR head with pending, missing, failed or untrusted required CI, or without matching VALIDATED and APPROVED evidence
- When factory merge SPEC-NNN runs
- Then the App refuses without posting a successful factory/merge-gate or merging
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC3: Protected merge

- Given a current awaiting_merge ledger with independent approval and a green full gate and trusted CI at the PR head
- When merge runs
- Then the App posts factory/merge-gate on that SHA, requests a normal protected merge conditional on the SHA and records merged only after verifying the remote outcome
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC4: Race and recovery

- Given a changed head, conflicting branch, ambiguous remote response or interrupted local ledger update
- When merge is retried
- Then conflicts refuse and an already verified identical merge reconciles once via the ledger API
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC5: Authority

- Given a disarmed factory, missing App credentials, unexpected repository or target main
- When publish or merge runs
- Then the factory refuses before remote mutation and never exposes credentials
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

## Contracts and interfaces

- Dispatch the commands above through `scripts/factory.ts` to a dedicated module. Provide a production GitHub adapter and inject its transport for offline tests. Tests use temporary repositories and simulated GitHub responses.
- Exit 0 on completion, 1 on refusal and 2 on invalid usage. Send actionable diagnostics to stderr.

## Expected files

- `scripts/factory.ts`, `src/ledger/**`, `schemas/ledger-event.v1.json`, `AGENTS.md`, `src/github/**`, `src/workflow/**`, `README.md`
- `tests/unit/github/**`, `tests/integration/github/**`, `tests/acceptance/SPEC-011/**` (validator only)

## Non-goals

- Production releases and Project metadata.

## Docs impact

Document command syntax, configuration, evidence requirements and retry behavior in README.
