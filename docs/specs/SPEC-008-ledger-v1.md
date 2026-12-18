---
id: SPEC-008
title: Ledger v1 with required evidence and kill switch
milestone: M2
issue: 11
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-007]
deferred_proofs: []
budget: default
---

# SPEC-008: Ledger v1 with required evidence and kill switch

## Objective

Make each spec transition a factory-owned, verifiable ledger entry that can advance only with the required evidence.

## Context

M2, issue #11. SPEC-005 defines event shape. R-11, R-25 and ADR 0004 require the factory to control writes and preserve failed attempts before SPEC-009 exposes workflow commands.

## Domain rules

- Read factory.yaml on each request. Ship armed: false. Only boolean true permits a transition. Verification stays available.
- Store UTF-8 ledger-event.v1 JSON lines in docs/ledger/SPEC-NNN.jsonl. End each line with LF. Genesis has null from and prev. Each later prev is lowercase SHA-256 of the preceding line excluding LF. Verify schema, spec, issue, continuity, evidence and links before writing. This detects broken links, without authenticating the tip.
- Serialize writers per spec, compare the requested tip to the current tip under lock and publish the extended file atomically. Refuse stale requests. Agents supply results only.
- Normal path is null → draft → approved → implementing → validating → reviewing → awaiting_merge → merged. Review changes return to implementing. A failed gate or incomplete result blocks progress. Resume blocked work at the failed stage after correction. Approval and merge are internal inputs only.
- Every exit from implementing or validating requires factory evidence. Run npm run gate:fast or npm run gate:full respectively in a clean checkout. Capture git HEAD and the process exit code directly. Reject missing evidence or changed HEAD without advancing. Ignore agent gate claims. A nonzero exit records blocked with evidence.
- Require READY and persist result deviations on entry to validating. Number validation rounds from 1. Record each full run once, including failures. Only a first-run zero with VALIDATED and one passing result per required criterion permits reviewing. Honor spec-approved deferred proofs only.
- After a failed validation, require a correction before a new numbered round. Route code defects to implementing and test defects to validating with a fresh validator assignment. Run the whole suite again. Invalidate prior success when the delivery SHA changes.

## Acceptance criteria

### AC1: Chain integrity

- Given a new ledger
- When the factory records draft and approved
- Then the first prev is null and the second hashes the exact first line
- layer: integration
- proof: compare bytes and verify successfully

### AC2: Corrupt history

- Given a changed first line, broken link, incomplete line or wrong spec
- When verification and append are attempted
- Then both refuse each fixture without writing
- layer: integration
- proof: exit 1 and unchanged bytes

### AC3: Kill switch

- Given armed is false, absent or invalid
- When any transition including creation is requested
- Then the factory refuses before running gates or writing
- layer: integration
- proof: zero runner calls and no filesystem changes

### AC4: Transition order

- Given a draft ledger
- When two writers request approval from the same tip, then one requests merged
- Then exactly one approval succeeds and the jump fails
- layer: integration
- proof: two total lines including draft

### AC5: Gate provenance

- Given an implementer claiming success and a factory fast gate exiting 1
- When validation is requested
- Then the factory records blocked with the tested SHA and actual exit 1
- layer: integration
- proof: inspect the last event

### AC6: Deviations

- Given a READY result with a deviation and a passing fast gate
- When the factory enters validating
- Then the durable entry contains the deviation and fast gate evidence before validator dispatch
- layer: integration
- proof: read the event before starting validation

### AC7: Round failure

- Given a failing full gate in round 1
- When the failure is classified as implementation or test defect
- Then review is denied and the next round requires the corresponding correction
- layer: integration
- proof: check both routes and reject a retry of round 1

### AC8: Complete round

- Given a corrected delivery in round 2
- When the first full run passes with complete VALIDATED evidence
- Then review opens for that SHA only
- layer: integration
- proof: check round and exit 0, reject missing criteria or changed HEAD

## Contracts and interfaces

- Extend ledger-event.v1 with conditional evidence (sha, gate, exit_code), deviations, round and failure classification. Preserve valid genesis examples.
- Export transition and verify from src/ledger/index.ts for the orchestrator. Use temporary repositories and controlled gate scripts in tests.
- factory ledger verify SPEC-NNN exits 0 silently for valid history, 1 with the first invalid line for bad history, 2 for usage or unreadable input.

## Expected files

- factory.yaml, schemas/ledger-event.v1.json, schemas/examples/**, src/ledger/**, scripts/factory.ts
- tests/unit/ledger/**, tests/integration/ledger/**, tests/acceptance/SPEC-008/** (validator only)
- README.md, AGENTS.md (reference ledger checks for R-11 and R-25, retain pending checkpoint and token enforcement)

## Non-goals

- Workflow commands (SPEC-009), owner tokens (SPEC-010), agent execution, GitHub synchronization, checkpoints (SPEC-019), production ledger entries and external signing.

## Docs impact

Document verification, evidence, failure recovery and the default disarmed configuration in README.md.
