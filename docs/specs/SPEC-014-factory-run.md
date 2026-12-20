---
id: SPEC-014
title: Run an assignment headless with Claude Code
milestone: M3
issue: 18
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-009]
deferred_proofs: []
budget: default
---

# SPEC-014: Run an assignment headless with Claude Code

## Objective

Execute the current assignment of a spec headless with Claude Code in a per-spec worktree, with the role set by the launcher and telemetry labelled in LangWatch.

## Context

M3, issue #18. Decision D5 (cost ceiling and LangWatch telemetry) and plan principle 5 (isolation instead of interpretation). SPEC-015 adds the cost ceiling on top of the run records, and SPEC-016 adds the Codex adapter.

## Domain rules

- `factory run <role> SPEC-NNN --tool claude` requires an armed factory, an approved spec whose bytes match the approved digest, and the packet that `next` stored for the current ledger tip. The role argument must equal the packet role. The run never writes the ledger and never submits.
- The worktree is `.factory/worktrees/SPEC-NNN`, a git worktree at the packet `base_sha`. The run creates it when it is absent. It reuses it when it is clean, or when its HEAD descends from `base_sha`, and it refuses otherwise. The main checkout is never modified.
- The launcher sets the role. It starts `claude -p` in the worktree with `--model` from the packet and `--output-format json`, and with a settings file generated per run under `.factory/runs/SPEC-NNN/`. The settings allow edits only inside the packet `writes` globs and the packet `result_path`. They deny reading `.env*` files and deny `git push`, `gh` and network fetch tools. The prompt is built from the packet only: spec path, role, reads, writes and result path.
- Telemetry is on when `LANGWATCH_OTEL_ENDPOINT` holds a usable http(s) URL, and off with no error when it is unset or blank. When it is on, the child gets `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_EXPORTER_OTLP_ENDPOINT` set to that URL, and `OTEL_RESOURCE_ATTRIBUTES` with `factory.spec`, `factory.role`, `factory.tool` and `factory.model`. The ingest key reaches the session only through an `otelHeadersHelper` script. The script reads `LANGWATCH_INGEST_KEY_FILE` (default `~/.config/langwatch/ingest-key`) and prints the bearer header only when the session endpoint equals the configured one. The key never appears in arguments, the child environment, run records or diagnostics.
- The session has a maximum duration of 60 minutes by default, overridable with `--timeout-minutes N`. When it is exceeded, the run stops the child process tree.
- After the session, the run writes one run record to `.factory/runs/SPEC-NNN/<tip>-<role>.json`. The record holds spec, role, tool, model, tip, start and end times, exit status, session id, input and output tokens, cost in USD as reported by the tool, and whether the result file exists and validates against `result.v1`.
- Exit 0 when the session ends and a valid result exists, 1 on refusal or failure, and 2 on invalid usage or an unsupported tool. Diagnostics go to stderr.

## Acceptance criteria

### AC1: Assignment binding

- Given an armed approved spec and the packet stored for its current tip
- When factory run runs with the packet role
- Then exactly one Claude Code session starts with the packet model, and a disarmed factory, a missing or stale packet, a role mismatch or changed spec bytes refuse before any session
- layer: integration
- proof: assert command outcome, captured launcher calls and resulting state in an isolated repository

### AC2: Worktree isolation

- Given a spec with or without an existing worktree
- When factory run starts
- Then the session runs in .factory/worktrees/SPEC-NNN at or after base_sha, a dirty worktree at an unrelated HEAD refuses, and the main checkout is unchanged
- layer: integration
- proof: assert git state of the worktree and of the main checkout in an isolated repository

### AC3: Role permissions

- Given a packet with writes globs and a result path
- When the launcher builds the session
- Then the generated settings allow edits only there, deny .env reads, git push, gh and network fetches, and the prompt names only packet data
- layer: unit
- proof: assert the generated settings and arguments for each role

### AC4: Telemetry on

- Given LANGWATCH_OTEL_ENDPOINT and an ingest key file
- When the session starts
- Then the child environment carries telemetry enablement, the endpoint and the four factory resource attributes, the headers helper returns the bearer only for the matching endpoint, and the key is absent from arguments, environment, records and output
- layer: integration
- proof: assert captured child environment, helper output and persisted files

### AC5: Telemetry off

- Given LANGWATCH_OTEL_ENDPOINT unset or blank
- When the session starts
- Then the child gets no telemetry variables and the run proceeds normally
- layer: integration
- proof: assert captured child environment and command outcome

### AC6: Run record

- Given a session that ends with JSON output and a result file
- When the run finishes
- Then one run record holds the usage, cost, session id, exit status and result validity, and the command exits 0 only for a valid result
- layer: integration
- proof: assert the record contents and exit codes for valid, invalid and missing results

### AC7: Failures

- Given a missing claude binary, a non-zero exit, unparsable output or an exceeded timeout
- When factory run runs
- Then it exits 1 with a specific diagnostic, writes a run record with the failure and leaves the ledger unchanged
- layer: integration
- proof: assert command outcome, record and ledger bytes

### AC8: Usage

- Given an unknown role, a malformed spec id, a missing --tool or --tool codex
- When factory run runs
- Then it exits 2 and names the problem, and codex is reported as unsupported until SPEC-016
- layer: integration
- proof: assert exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts run <role> SPEC-NNN --tool claude [--timeout-minutes N]` dispatches to `src/run/`. Inject the process launcher so that tests never start a real Claude Code session.
- `scripts/otel-headers.ts` is the headers helper. It prints a JSON object of headers.

## Expected files

- `scripts/factory.ts`, `scripts/otel-headers.ts`, `src/run/**`, `README.md`
- `tests/unit/run/**`, `tests/integration/run/**`, `tests/acceptance/SPEC-014/**` (validator only)

## Non-goals

- Cost ceiling enforcement (SPEC-015), the Codex adapter (SPEC-016), role skills (SPEC-017) and the drive loop (SPEC-018).
- Writing run data to the ledger.

## Docs impact

Document the run command, worktree, permissions, telemetry variables, run record and exit codes in README.
