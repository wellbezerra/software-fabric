---
id: SPEC-016
title: Run an assignment headless with Codex
milestone: M3
issue: 20
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-014, SPEC-015]
deferred_proofs: []
budget: default
---

# SPEC-016: Run an assignment headless with Codex

## Objective

Let `factory run` execute an openai-rail assignment headless with Codex in the per-spec worktree, with the same binding, records, budget and telemetry as Claude Code.

## Context

M3, issue #20. SPEC-014 built `factory run --tool claude` and reserved `--tool codex`. SPEC-015 counts run costs against the ceiling. Codex has no settings-file permission rules or headers helper, so the factory checks write paths after the session and exports telemetry itself.

## Domain rules

- `factory run <role> SPEC-NNN --tool codex` uses the SPEC-014 binding rules unchanged. `--tool codex` requires a packet whose rail is `openai`, and `--tool claude` requires rail `claude`. A mismatch refuses before any session.
- The launcher starts `codex exec` with `-m <packet model>`, `-s workspace-write`, `-C .factory/worktrees/SPEC-NNN`, `--json` and `--ephemeral`. It adds `--add-dir` only for the directory of the packet `result_path`. It never passes `--dangerously-bypass-approvals-and-sandbox`, `danger-full-access`, `--cloud` or `--remote`. The prompt comes from the same packet-only builder as Claude Code.
- After the session, the factory lists the paths that changed in the worktree since the session started, committed or not. Any path outside the packet `writes` globs fails the run with exit 1, and the record lists those paths.
- Usage comes from the Codex JSON event stream: the thread id from `thread.started`, and input, cached input and output tokens from the last `turn.completed`. Cost in USD is computed from `factory.yaml` `prices.<model>` with `input_usd_per_mtok` and `output_usd_per_mtok`. Cached input is charged at the input price unless `cached_input_usd_per_mtok` is set. A model with no price gets a null cost, which SPEC-015 counts as unmeasured. The run record has the SPEC-014 shape with `tool: codex`.
- Telemetry is on under the same SPEC-014 condition. After the session, the factory itself posts one OTLP/HTTP trace span to `LANGWATCH_OTEL_ENDPOINT`. The span carries `factory.spec`, `factory.role`, `factory.tool`, `factory.model`, the token counts, the cost and the exit status. The bearer header comes from the ingest key file, read by the factory process only. The key never reaches the Codex process, its arguments, records or diagnostics. An export failure prints a warning and does not change the run outcome.
- SPEC-015 budget refusal before a session and blocking after a session apply to Codex runs exactly as to Claude Code runs.
- Exit codes are those of SPEC-014. `--tool codex` is no longer reported as unsupported.

## Acceptance criteria

### AC1: Rail binding

- Given packets on the openai and claude rails
- When factory run runs with --tool codex and --tool claude
- Then codex starts exactly one session only for an openai packet with its model, and every tool and rail mismatch refuses before any session
- layer: integration
- proof: assert captured launcher calls and command outcome in an isolated repository

### AC2: Sandbox arguments

- Given an openai packet with writes globs and a result path
- When the Codex launcher builds the session
- Then the arguments hold workspace-write, the worktree, json, ephemeral and only the result directory as an extra directory, with no bypass, full-access, cloud or remote flag and no credentials
- layer: unit
- proof: assert the built command and arguments for each role

### AC3: Write policy

- Given sessions that change paths inside and outside the writes globs, committed and uncommitted
- When the run finishes
- Then changes inside pass, any change outside exits 1 with every offending path in the record
- layer: integration
- proof: assert record contents and exit codes in an isolated repository

### AC4: Usage and cost

- Given a JSON event stream with token usage, with and without a configured price
- When the run finishes
- Then the record holds the thread id, token counts and the computed cost, or a null cost without a price
- layer: integration
- proof: assert record contents for each price configuration

### AC5: Telemetry export

- Given LANGWATCH_OTEL_ENDPOINT, an ingest key file and a stub collector
- When a Codex run finishes
- Then one span with the factory attributes and the bearer header reaches the collector, the key is absent from the Codex environment, arguments, records and output, an unset endpoint exports nothing, and a failing collector only warns
- layer: integration
- proof: assert captured collector requests, child environment, persisted files and exit codes

### AC6: Failures

- Given a missing codex binary, a non-zero exit, a stream without turn.completed or an exceeded timeout
- When factory run runs with --tool codex
- Then it exits 1 with a specific diagnostic, writes a record and leaves the ledger unchanged
- layer: integration
- proof: assert command outcome, record and ledger bytes

### AC7: Budget

- Given priced Codex records that reach the ceiling
- When factory run runs again or a session crosses the ceiling
- Then the SPEC-015 refusal and budget block apply to the Codex run
- layer: integration
- proof: assert ledger events, launcher calls and exit codes

## Contracts and interfaces

- `node scripts/factory.ts run <role> SPEC-NNN --tool codex [--timeout-minutes N]`. The launcher and the trace exporter are injectable for offline tests.
- `factory.yaml` gains an optional `prices` map.

## Expected files

- `scripts/factory.ts`, `src/run/**`, `src/budget/**`, `README.md`, `docs/**/*.md`
- `tests/unit/run/**`, `tests/integration/run/**`, `tests/acceptance/SPEC-016/**` (validator only)

## Non-goals

- Codex Cloud, remote app servers and resuming Codex sessions.
- Fetching provider prices automatically.

## Docs impact

Document the Codex tool, sandbox, write policy, prices configuration and telemetry export.
