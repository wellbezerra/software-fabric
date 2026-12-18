---
id: SPEC-005
title: JSON Schemas v1 and factory validate
milestone: M1
issue: 7
kind: factory
risk: medium
protected_paths: []
flags: []
depends_on: [SPEC-001]
deferred_proofs: []
budget: default
---

# SPEC-005: JSON Schemas v1 and factory validate

## Objective

Everything an agent hands to the factory, and everything the factory hands to an agent or writes as state, has a versioned JSON Schema, and `factory validate` refuses any file that breaks it. Agents hand in a result file, never free text, so a validator's approval carries its evidence per acceptance criterion.

## Context

Milestone M1, issue #7. Principles 3 and 4 of the plan: agents never write state, and contracts are versioned JSON. Decision #43 (ADR 0004) adds the validator result: status per criterion, duration, and reproducible evidence for each failure. The previous template parsed `KEY: value` packets by hand; this spec replaces them with JSON Schema (validator library accepted in owner decision D-3). The spec front matter schema is SPEC-006; transition rules and the hash chain are SPEC-008.

## Domain rules

- Schemas live in `schemas/` as JSON Schema 2020-12: `packet.v1.json`, `result.v1.json`, `ledger-event.v1.json`. Each has an `$id` and rejects unknown fields at every level. Every rule below is in the schema itself, so any JSON Schema validator (in any tool) gives the same answer.
- Every document carries `"schema": "<name>.v1"`; `factory validate` picks the schema from it.
- Common fields: `spec` matches `^SPEC-\d{3}$`; `role` is one of `planner`, `implementer`, `validator`, `reviewer`, `pr-reviewer`; `model` and `tool` are non-empty strings; times are RFC 3339; SHAs are 40 lowercase hex.
- `packet.v1` (factory → agent): `spec`, `issue`, `role`, `rail` (`claude` or `openai`), `model`, `base_sha`, `reads` and `writes` (lists of globs), `result_path`.
- `result.v1` (agent → factory): `spec`, `role`, `model`, `tool`, `head_sha`, `started_at`, `duration_ms`, plus by role:
  - implementer: `status` `READY` or `BLOCKED`; `files`; `gates` (each `name` and `status` `pass` or `fail`); `deviations` (each `path` and `reason`, may be empty). `READY` needs every gate `pass`; `BLOCKED` needs `notes`.
  - validator: `verdict` `VALIDATED` or `REJECTED`; `criteria`, one per criterion: `id` (`^AC\d+$`), `status` `pass`, `fail` or `deferred`, `duration_ms`. A `fail` needs `evidence` (`command`, `exit_code`, `output`); a `deferred` needs `reason`. `VALIDATED` needs no `fail`; `REJECTED` needs at least one.
  - reviewer and pr-reviewer: `verdict` `APPROVED` or `CHANGES_REQUESTED`; `findings` (each `file`, `line`, `severity` `blocker` or `minor`, `problem`). `APPROVED` has no `blocker`; `CHANGES_REQUESTED` has at least one finding. pr-reviewer also needs `pr` (positive integer).
- `ledger-event.v1`, one per line of `docs/ledger/SPEC-NNN.jsonl`: `ts`, `spec`, `issue`, `from` (state or `null`), `to` (state), `role`, `model`, `tool`, `verdict` (or `null`), `notes` (or `null`), `prev` (64 lowercase hex or `null`). States: `draft`, `approved`, `implementing`, `validating`, `reviewing`, `awaiting_merge`, `merged`, `blocked`.
- `factory validate <file>...` validates `.json` files as one document and `.jsonl` files line by line. Each problem is one line: `<file>[:<line>] <JSON pointer> <message>`. Exit 0 (all valid), 1 (problems, including malformed JSON) or 2 (usage, or a file that cannot be read).
- Schemas are read from disk at run time, never imported as modules.

## Acceptance criteria

### AC1: The documented examples are valid

- Given `schemas/examples/`, with one valid example per schema and per role of `result.v1`
- When `node scripts/factory.ts validate schemas/examples/*` runs
- Then it exits 0 and prints nothing
- layer: integration
- proof: exit 0, empty output

### AC2: Unknown, missing and out-of-enum fields are named

- Given three copies of the implementer example: one with an extra top-level field `extra`, one without `model`, one with `status` `DONE`
- When `factory validate` runs on the three
- Then it exits 1 with one problem line per file, naming the file and the field
- layer: integration
- proof: exit 1; three lines naming `extra`, `model` and `status`

### AC3: A validator approval cannot hide a failure

- Given validator results: (a) `VALIDATED` with one criterion `fail`; (b) `REJECTED` with a `fail` without `evidence`; (c) a `deferred` without `reason`; (d) `REJECTED` with every criterion `pass`
- When `factory validate` runs on each
- Then each exits 1
- layer: integration
- proof: four exit codes 1, each with at least one problem line

### AC4: Review verdicts match their findings

- Given a reviewer result `APPROVED` with a `blocker` finding, a reviewer result `CHANGES_REQUESTED` with no findings, and a pr-reviewer result without `pr`
- When `factory validate` runs on each
- Then each exits 1
- layer: integration
- proof: three exit codes 1

### AC5: An implementer cannot report READY over a failing gate

- Given an implementer result `READY` with one gate `fail`, and one `BLOCKED` without `notes`
- When `factory validate` runs on each
- Then each exits 1
- layer: integration
- proof: two exit codes 1

### AC6: Ledger lines are checked one by one

- Given a `.jsonl` file with three events where line 2 has `to` `shipped` and line 3 has a `prev` of 10 characters
- When `factory validate` runs on it
- Then it exits 1 naming lines 2 and 3, and nothing about line 1
- layer: integration
- proof: exit 1; lines prefixed `<file>:2` and `<file>:3` only

### AC7: Packets are checked

- Given a packet with `role` `maintainer`, and a packet without `result_path`
- When `factory validate` runs on each
- Then each exits 1 naming the field
- layer: integration
- proof: two exit codes 1

### AC8: Usage errors and broken input

- Given no arguments, a missing file, a file with malformed JSON, and a document with `"schema": "unknown.v1"`
- When `factory validate` runs on each
- Then it exits 2, 2, 1 and 1
- layer: integration
- proof: the four exit codes

## Contracts and interfaces

- `schemas/{packet,result,ledger-event}.v1.json`, `schemas/examples/*.json` and `*.jsonl`.
- `scripts/factory.ts` (subcommand `validate`; later specs add subcommands); npm script `factory`.
- Pure logic in `src/contracts/`: load schemas from a directory, validate a document, format problems.
- Dependencies `ajv` and `ajv-formats`, exact versions.

## Expected files

- `schemas/**`, `scripts/factory.ts`, `src/contracts/**`
- `package.json` (dependencies and scripts), `package-lock.json`, `README.md`
- `tests/unit/contracts/**`, `tests/integration/contracts/**`, `tests/acceptance/SPEC-005/**`
- Coupled tests: the SPEC-001 fixtures (`tests/integration/gates/helpers.ts`, `tests/acceptance/SPEC-001/support.ts`) copy `src/` and `scripts/` but not `schemas/`; reading schemas at run time keeps them green. If they still break, fixing them is allowed.

## Non-goals

- The spec front matter schema and `factory check` (SPEC-006); `models.yaml` and the protected acceptance suite (SPEC-007); transition rules, hash chain and who writes the ledger (SPEC-008); checkpoints (SPEC-019); packaging `factory` as an installed binary.

## Docs impact

README "Contracts": the three schemas, the examples, and how to run `factory validate`.
