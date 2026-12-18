---
id: SPEC-009
title: Factory workflow commands
milestone: M2
issue: 12
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-008]
deferred_proofs: []
budget: default
---

# SPEC-009: Factory workflow commands

## Objective

Let an operator drive a spec from draft through review with four local commands that issue task packets, validate agent results and advance the verified ledger using factory-run gates.

## Context

M2, issue #12. SPEC-006 defines the template, SPEC-007 selects models and SPEC-008 owns transitions. The owner also reported that directory errors in bare factory check can silently hide all specs. Tests use temporary Git repositories and internal approval fixtures until SPEC-010.

## Domain rules

- new SPEC-NNN <slug> --title <text> --milestone M<N> --issue <N> creates docs/specs/SPEC-NNN-<slug>.md from TEMPLATE.md and records draft through transition. Use the supplied identity, template defaults and editable TODO text for unfinished content, with one integration criterion. Validate with checkSpec before publishing. Reject unsafe slugs, duplicate IDs, existing ledgers and invalid inputs. Never overwrite another writer's file. Remove only this invocation's new draft if initialization fails.
- status SPEC-NNN verifies history and prints {spec, issue, state, tip, round, armed}. Tip hashes the last line without LF. Round is null before validation, then the latest round number. Status is read-only even when disarmed.
- next SPEC-NNN [--rail claude|openai] requires armed true and a valid spec and ledger. Approved enters implementing. Implementing, validating and reviewing issue implementer, validator and pr-reviewer packets respectively. Repeat calls at the same tip and HEAD reuse the same assignment. Refuse draft, blocked, awaiting_merge and merged. Never synthesize approval or merge.
- Use models.yaml and default_rail. Validate packet.v1 before output. Use current HEAD as base_sha. Implementer reads the spec and project sources and writes only Expected files patterns outside the acceptance suite. Extract backtick-delimited paths and globs in Expected files, preserve brace globs and fail closed on ambiguous or unsafe paths. Validator reads only the spec and referenced public contracts and writes only tests/acceptance/SPEC-NNN/**. PR reviewer reads the spec and delivery and writes nothing. Do not expose ledger, checkpoints, tokens or secret files as agent work targets.
- Store the issued packet under .factory/packets/<id>/<tip>.json and set result_path to .factory/results/<id>/<tip>.json. Bind submit SPEC-NNN to the current tip and issued assignment. Refuse stale, missing, conflicting or replayed assignments. Require result.v1, matching spec, role, assigned model and current head_sha. Check independence against the actual implementer. Reject before gates on contract errors. Agent gate claims never advance state.
- An implementer can submit a descendant of base_sha. Require declared deviations for changed paths outside Expected files and refuse acceptance changes. Pass READY or BLOCKED and deviations through SPEC-008. The factory runs gate:fast. Preserve failed attempts and their evidence.
- A validator may add a separate acceptance-only commit after packet issuance. Allow a changed validation HEAD only for a verified descendant consisting solely of commits confined to this spec's acceptance directory, with no merges. Enforce the same exception on ledger verification using the recorded SHAs. Run gate:full on the exact final SHA. Preserve the round, criterion and failure rules of SPEC-008. A failed validation may be classified with submit's --failure implementation|test. A blocked outcome exits 1, preserving the event. Never retry automatically.
- PR review requires the validated SHA. APPROVED enters awaiting_merge and CHANGES_REQUESTED returns to implementing. All state changes use the ledger API with the expected tip. Keep gate output off stdout. With no file arguments, check treats only ENOENT on docs/specs as an empty collection. Other directory read errors name the path and exit 2.

## Acceptance criteria

### AC1: Draft creation

- Given an armed project with the template
- When new runs twice for the same ID with different slugs
- Then one checkable draft and one genesis event exist
- layer: integration
- proof: exit 0 then 1 and unchanged original bytes

### AC2: Safe inspection

- Given a draft with armed false
- When status, new for another ID, next and submit run
- Then status reports the verified tip and the other commands refuse without writes or gates
- layer: integration
- proof: compare output, tree and gate markers, then corrupt the ledger and confirm status fails

### AC3: Assignment

- Given draft and internally approved fixtures
- When next runs on draft and twice on approved with the OpenAI rail
- Then draft refuses and the other calls yield identical valid implementer packets and one implementing transition
- layer: integration
- proof: check model, permissions, result path, base SHA and ledger length

### AC4: Result binding

- Given an active assignment
- When submit receives malformed JSON, wrong role, model, spec or SHA, an undeclared deviation or a replay
- Then each refuses without running gates or changing history
- layer: integration
- proof: compare ledger bytes and runner counts per case

### AC5: Implementation evidence

- Given READY results claiming success with a declared deviation
- When submit runs against fast gates exiting 1 and 0
- Then blocked and validating respectively record real evidence and the passing event preserves the deviation
- layer: integration
- proof: inspect both ledgers and the blind validator packet

### AC6: Validation boundary

- Given a validator assignment and complete VALIDATED result
- When submit sees an acceptance-only commit, a mixed commit or a failing full gate
- Then only a passing acceptance-only delivery reaches reviewing, mixed changes refuse before execution and a failed run records blocked
- layer: integration
- proof: check exact tested SHA, round, exit code and verified history

### AC7: Review routing

- Given read-only PR reviewer packets on validated deliveries
- When submit receives approval, findings or an altered HEAD
- Then the first two reach awaiting_merge and implementing respectively and the third refuses
- layer: integration
- proof: verify resulting states and no merge

### AC8: Directory errors

- Given docs/specs is missing or is a regular file
- When factory check runs without file arguments
- Then only the missing directory passes
- layer: integration
- proof: exit 0 for ENOENT and 2 naming docs/specs for ENOTDIR

## Contracts and interfaces

- node scripts/factory.ts with the syntax above. Successful new, status and submit print one status JSON object. next prints one packet. Diagnostics go to stderr. Exit 0 on success, 1 on refusal or blocked result, 2 on usage or unreadable required inputs.
- Reuse packet.v1, result.v1 and ledger-event.v1. Keep armed false by default.

## Expected files

- `scripts/factory.ts`, `src/workflow/**`, `src/ledger/**`, `src/specs/**`, `README.md`
- `tests/unit/workflow/**`, `tests/integration/workflow/**`, `tests/integration/ledger/**`, `tests/acceptance/SPEC-009/**` (validator only)

## Non-goals

- Owner tokens, automatic recovery, agent execution, GitHub synchronization, merge execution and checkpoint storage.

## Docs impact

Document the four commands, packet and result paths, approval boundary, failure handling and an example session in README.
