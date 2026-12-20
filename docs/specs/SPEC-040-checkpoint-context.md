---
id: SPEC-040
title: "Checkpoint per transition and selective factory context"
milestone: M4
issue: 25
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-008, SPEC-009, SPEC-018]
deferred_proofs: []
budget: default
---

# SPEC-040: Checkpoint per transition and selective factory context

## Objective

Let any tool resume one spec from a verified, compact snapshot of its latest factory transition.

## Context

M4, issue #25. It replaces SPEC-039 (after SPEC-037, SPEC-036 and SPEC-019). SPEC-039 was validated on all criteria with a green full gate (505b8ee), but the PR review refused it twice under R-16: its branch carried the acceptance suites of the replaced attempts, outside its Expected files, and a third round is refused (#160). This attempt starts from ce19576, which is 505b8ee with those suites removed; its diff against develop holds only Expected files and its full gate is green. The implementation is complete: the implementer verifies it and changes code only if a criterion fails. Acceptance fixtures that need a test recovery must use a models file whose Claude validator differs from `tiers.large` (ADR 0005). The ledger remains authoritative. A checkpoint is a disposable projection. A tool should be able to request only the state it needs without parsing history or accessing a memory server.

## Domain rules

- Under the existing ledger lock, each successful append publishes the latest checkpoint by atomic replacement in the same directory. A recovery batch publishes its final event only. A rejected transition leaves both files unchanged.
- Derive the snapshot from verified history. Use the same spec, issue, state, tip and round as factory status, plus the last event's ts. Exclude armed, notes, credentials, prompts, results and other free text.
- Never follow symlinks in the checkpoint path. Reject unsafe paths before append. If publication fails after append, report the committed tip and checkpoint error, preserve the ledger and never replay an event to repair a snapshot.
- Context verifies history on every call. For missing, malformed or mismatched snapshots, derive the same output from the verified ledger without writing. Never use a snapshot to recover invalid history. The next successful transition refreshes the file.
- Only the factory writes checkpoints. Preserve submission and gate checks. A valid generated checkpoint for the active spec can coexist with drive, gates and delivery. Reject agent checkpoint changes and unrelated dirty files. Keep historical ledgers readable without backfill.

## Acceptance criteria

### AC1: Latest verified snapshot

- Given a fresh spec and a sequence of legal transitions including a two-event recovery
- When the factory appends each batch
- Then one schema-valid checkpoint matches the verified final tip and status after every batch
- layer: integration
- proof: validate each file and compare all projected values to independent ledger fixtures

### AC2: Selective context

- Given a valid history with sensitive sentinel text in notes
- When context runs with no selector or a subset of fields, armed or disarmed
- Then it emits exactly the requested JSON fields and no sentinel, with no filesystem changes
- layer: integration
- proof: compare stdout, stderr, exit status and file contents in temporary repositories

### AC3: Missing or untrusted state

- Given missing, stale, malformed or forged checkpoints and a separate case with corrupt history
- When context runs
- Then valid history yields its canonical projection and corrupt history fails without emitting any context
- layer: integration
- proof: exercise each fixture and verify read-only behavior and diagnostics

### AC4: Safe writes

- Given a rejected transition, a symlink target and an injected replacement failure
- When the factory attempts each operation
- Then rejected and unsafe writes change nothing, and a post-append error leaves one verified append and recoverable context
- layer: integration
- proof: compare ledger bytes, checkpoint bytes, external target and error output

### AC5: Workflow compatibility

- Given a factory checkpoint in a spec checkout
- When drive and gate checks run or an agent attempts to submit a checkpoint change
- Then a factory checkpoint derived from the verified ledger, including one left behind when the checkout ledger moved ahead, permits progress, while agent writes, a checkpoint that no verified ledger state produces and unrelated dirty files are refused
- layer: integration
- proof: exercise checkout, hook, submit and gate boundaries in isolated Git fixtures

### AC6: Invalid requests

- Given an invalid ID, absent ledger, empty selector, duplicate or unknown field, or extra argument
- When context runs
- Then argument errors exit 2 and history errors exit 1 with empty stdout and a diagnostic on stderr
- layer: integration
- proof: assert exit codes and streams for every case

## Contracts and interfaces

- `schemas/checkpoint.v1.json` defines a closed object in `docs/checkpoints/SPEC-NNN.json`. Required fields in output order are schema (literal checkpoint.v1), spec, issue, state, tip, round (nullable) and ts. Reuse ledger and status constraints.
- `node scripts/factory.ts context SPEC-NNN [--fields field,field]` accepts one or more distinct names from that list. Print one compact JSON object in canonical field order followed by LF and exit 0. Default to all fields. Include context in CLI usage.

## Expected files

- `schemas/checkpoint.v1.json`, `scripts/factory.ts`, `src/checkpoint/**`, `src/contracts/**`, `src/ledger/**`
- `src/workflow/**`, `src/drive/**`, `src/hooks/**`, `scripts/hooks/pre-commit.ts`, `src/run/**`
- `tests/unit/**`, `tests/integration/**`, `tests/acceptance/SPEC-040/**` (validator only for acceptance)
- `docs/contracts.md`, `docs/workflow.md`, `docs/drive.md`, `README.md`

## Non-goals

- Memory adapters, network calls, cross-tool execution, historical migrations, new ledger events or changes to approval and merge policy.

## Docs impact

Document the schema, selector examples, fallback behavior, ownership and recovery after a publication error.
