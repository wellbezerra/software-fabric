---
id: SPEC-046
title: "Assignments read models from the factory checkout"
milestone: M3
issue: 206
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-007, SPEC-018, SPEC-033]
deferred_proofs: []
budget: default
---

# SPEC-046: Assignments read models from the factory checkout

## Objective

Every assignment that drive issues or checks takes its model from the `models.yaml` of the factory checkout where the command runs, never from the spec worktree, so a spec branch cannot decide the models of its own roles.

## Context

Issue #206. The owner moved the Claude rail reviewer and PR reviewer to `claude-opus-5-5` and the small tier to `claude-sonnet-5-5` (#201, ADR 0006). Drive passes the spec worktree as the root of `next`, `run` and `submit`, and `makePacket` in `src/workflow/assignment.ts` reads `models.yaml` from that root. SPEC-025, 038, 041, 042, 043, 044 and 045 were branched before #201, so their PR review would still run on `claude-haiku-5-5`, and no role may merge develop into a spec branch (#120).

After this spec merges, the orchestrator brings each in-flight factory checkout (`.factory/spec-NNN-base`, never a `spec/NNN-*` branch) up to `develop`, so drive runs this code with the current models. Spec branches, ledgers and approvals stay untouched.

## Domain rules

- The factory checkout is the directory where the factory command runs. For `drive`, it is drive's root, not `.factory/worktrees/SPEC-NNN`.
- When drive issues, reuses or checks an assignment (`next`, `run`, `submit`, `--recover`, `--escalate`), the role's model, the escalation model (`tiers.large`) and the rail's default come from the factory checkout's `models.yaml`.
- The spec worktree's `models.yaml` never affects an assignment, whether committed on the spec branch or changed in the worktree.
- `next`, `run` and `submit` invoked directly in a checkout read that checkout's `models.yaml`, as today.
- Everything else is unchanged: independence from the implementer and from every earlier validator (R-09, SPEC-029), stored-packet reuse and refusal ("conflicting stored assignment"), budget, gates, ledger schemas and CLI flags.
- A missing or invalid factory `models.yaml` refuses before any session or ledger write, exits 1 and names the factory path. There is no fallback to the worktree file.

## Acceptance criteria

### AC1: Drive takes every role's model from the factory checkout

- Given a factory checkout whose Claude rail implementer, validator and PR reviewer models differ from those in the spec worktree's committed `models.yaml`
- When drive runs an approved spec through implementation, validation and PR review with fake sessions
- Then every packet and run record names the factory checkout's model, and none names a worktree-only model
- layer: integration
- proof: packet and run-record `model` fields across the three steps

### AC2: Recovery and escalation follow the factory checkout

- Given a spec blocked by a test failure, and a worktree `models.yaml` whose validator and `tiers.large` differ from the factory checkout's
- When drive runs with `--recover test`, and separately with `--recover test --escalate`
- Then the recovery validator uses the factory validator model, and with `--escalate` the factory `tiers.large` model, and an independence conflict is refused with the conflicting model named and nothing written
- layer: integration
- proof: packet model, `escalated`, exit codes and an unchanged ledger on refusal

### AC3: A worktree change to models.yaml changes nothing

- Given an assignment in progress, and a spec worktree whose `models.yaml` is then edited to name another PR reviewer model
- When drive continues to the PR review step
- Then the PR reviewer packet names the factory checkout's model
- layer: integration
- proof: PR reviewer packet model equals `models get pr-reviewer` in the factory checkout

### AC4: run and submit check against the factory checkout

- Given a stored packet at the current tip whose model differs from the factory checkout's model for its role
- When drive reaches `run` or `submit` for it
- Then it refuses with "conflicting stored assignment" before any session, and writes nothing
- layer: integration
- proof: exit code, refusal text, zero launches and an unchanged ledger

### AC5: Direct commands keep reading their own checkout

- Given a checkout that is both the factory root and the spec root
- When `next` runs in it with and without `--rail`
- Then the packet model equals `models get <role> [--rail <rail>]` in that checkout
- layer: integration
- proof: packet model for both rails

### AC6: A missing factory models file refuses

- Given a factory checkout without a valid `models.yaml`, and a spec worktree with a valid one
- When drive would issue the next assignment
- Then it exits 1 naming the factory `models.yaml` path, with no session, packet or ledger event
- layer: integration
- proof: exit code, stderr path, zero launches and an unchanged ledger

## Contracts and interfaces

- `makePacket` and the `next`, `run` and `submit` paths take the factory root for models separately from the spec root. Drive passes its own root.
- No CLI flag, schema or ledger field changes.

## Expected files

- `docs/specs/SPEC-046-trusted-models.md`, `docs/drive.md`, `docs/workflow.md`, `docs/run.md`
- `src/drive/**`, `src/workflow/**`, `src/run/**`, `scripts/factory.ts`
- `tests/unit/drive/**`, `tests/unit/workflow/**`, `tests/unit/run/**`
- `tests/integration/drive/**`, `tests/integration/workflow/**`, `tests/integration/run/**`, `tests/helpers/**`
- `tests/acceptance/SPEC-046/**` (validator only)

## Non-goals

- Reading skills, schemas or gates from the factory checkout. Updating spec branches from develop (#120). Changing `models.yaml` or any model choice.

## Docs impact

`docs/drive.md`, `docs/workflow.md` and `docs/run.md` say that drive takes models from its own checkout, not from the spec worktree.
