---
id: SPEC-012
title: Synchronize factory work with Project 6
milestone: M2
issue: 15
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-011]
deferred_proofs: []
budget: default
---

# SPEC-012: Synchronize factory work with Project 6

## Objective

Keep the software-factory workspace in Project #6 consistent with verified factory state.

## Context

M2, issue #15. ADR-0002 reserves production review for the owner.

## Domain rules

- Declare related work in factory.yaml under project.related.<SPEC-NNN> as a list of {kind, title, milestone, issue?}. Kind is task, decision or epic. Use the spec front matter for its own identity. Resolve by explicit issue number or exact title and milestone, creating only absent entries and rejecting ambiguity.

- Authenticate remote operations as the configured GitHub App installation. Keep credentials out of arguments, diagnostics and persisted output.
- Require an armed factory for writes. Use current remote identities and verified ledger evidence. Refuse ambiguous matches and never bypass branch protection.
- Reconcile partial writes by reading their authoritative state before retrying.

- Use opt-in project configuration in factory.yaml. Map draft to Ready, approved and implementing to In progress, validating and reviewing and awaiting_merge to In review, blocked to Blocked and merged to Done. Support explicit overrides. Include creation and reconciliation for missing tracked issues, with stable identity and a verified issue number for each existing spec. Use the SPEC-011 client and run sync after CLI transitions including blocked outcomes.

## Acceptance criteria

### AC1: Issue identity

- Given a tracked spec, task, decision or milestone epic
- When factory sync SPEC-NNN reconciles its declared related issues
- Then each canonical issue is represented once in Project #6, with epics associated with their milestone
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC2: Status transitions

- Given a configured mapping of ledger states to Project Status options and issue Sprint and Size values
- When a ledger transition succeeds
- Then the factory projects the verified current state and configured fields, including Workspace software-factory and Kind
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC3: Pull request metadata

- Given a PR and its authoritative issue
- When sync runs twice
- Then the owner is assigned and issue labels, milestone and Project fields are present on one PR item
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC4: Issue links

- Given implementation and spec-text PRs
- When sync checks their linkage
- Then implementation uses Closes #N and spec-text uses the issue-linked development branch without closing the issue
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC5: Recovery

- Given a transient failure after the local transition or a partially applied update
- When sync runs again
- Then it rereads the ledger and remote state and converges without duplicate items or replayed transitions
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

### AC6: Configuration

- Given missing or ambiguous fields, options or issue identity, insufficient rights or a disarmed factory
- When sync runs
- Then the command reports the specific missing prerequisite and refuses unsafe writes
- layer: integration
- proof: assert command outcome, captured adapter calls and resulting state in an isolated fixture

## Contracts and interfaces

- Dispatch the commands above through `scripts/factory.ts` to a dedicated module. Provide a production GitHub adapter and inject its transport for offline tests. Tests use temporary repositories and simulated GitHub responses.
- Exit 0 on completion, 1 on refusal and 2 on invalid usage. Send actionable diagnostics to stderr.

## Expected files

- `scripts/factory.ts`, `src/github/**`, `AGENTS.md`, `src/project/**`, `src/workflow/**`, `README.md`
- `tests/unit/project/**`, `tests/integration/project/**`, `tests/acceptance/SPEC-012/**` (validator only)

## Non-goals

- Release batch composition and production tags.

## Docs impact

Document command syntax, configuration, evidence requirements and retry behavior in README.
