---
id: SPEC-058
title: "Let a test recovery reuse an earlier validator model"
milestone: M3
issue: 226
kind: factory
risk: medium
protected_paths: []
flags: []
depends_on: [SPEC-018, SPEC-029, SPEC-033]
deferred_proofs: []
budget: default
---

# SPEC-058: Let a test recovery reuse an earlier validator model

## Objective

Let `--recover test` start a validator whose model already validated an earlier round of the spec, as long as it differs from the implementer.

## Context

Issue #226 and the owner's decision #231: after a rejected round on the rail's validator model, a test recovery is refused with `recovery validator used an earlier validator's model <model>`, so the block has no way out without `--escalate`.

This replaces SPEC-056, which used its two rounds. Its implementation was sound; its text was not. AC4 quoted a refusal that `submit` never reaches, and two merged suites still asserted the removed rule. Here every refusal is quoted from the code, and the branch already carries the owner-approved updates of SPEC-029 AC4 and SPEC-033 AC2 (texts and suites).

The implementer may port f2d4d52 (branch `spec/056-recovery-same-validator`) and adapt it to the models of ADR 0008. Do not port 4a725f6: the refusals of `submit` stay as they are.

## Domain rules

- The model of a test recovery is chosen as today: the rail's validator model, or `tiers.large` with `--escalate`. It may equal the model of any earlier validator event.
- The text `earlier validator's model` appears in no output of `next`, `submit` or `drive`.
- The recovery model must still differ from the implementer's. Otherwise `next` and `drive` exit 1 with a message that contains `used the implementer's model <model>`.
- A recovery is still a fresh session: its `blocked` to `validating` event has a `validatorAssignment` that no earlier event has (a round 1 has none), and its delivery moves HEAD. A result with an unchanged HEAD is refused by `submit` with `test recovery must move HEAD`.
- A result whose model is not its packet's model is still refused by `submit` with `result does not match assignment, model or current HEAD`.
- Round limit, budget, gates, evidence and approval do not change.
- Where the ledger is: `next` and `submit` use `docs/ledger/SPEC-NNN.jsonl` of the checkout they run in. `drive` works in `.factory/worktrees/SPEC-NNN`: on first use it copies the ledger there, and from then on appends only to that copy. "Ledger unchanged" for a drive refusal means that the copy, when it exists, has the same events as the ledger drive started from.

## Acceptance criteria

### AC1: Drive recovers with the same validator model

- Given a spec blocked by a rejected round 1 validated by the rail's validator model
- When `factory drive SPEC-NNN --recover test` runs with fake sessions that validate and approve
- Then the first session is one validator on that same model, the copy of the ledger gains a `blocked` to `validating` event with `failure` `test`, `round` 2 and a new `validatorAssignment`, and the spec reaches `merged`
- layer: integration
- proof: session calls and ledger events

### AC2: Next and submit accept the reused model

- Given the same blocked spec
- When `next --recover test` runs, an acceptance-only commit is made and `submit` receives a passing result
- Then both exit 0, the packet names the round 1 validator model, and the ledger ends in `reviewing`
- layer: integration
- proof: exit codes, packet and ledger events

### AC3: The implementer's model is still refused

- Given the same blocked spec and a `models.yaml` whose `tiers.large` is the implementer's model
- When `next --recover test --escalate` runs, and `drive --recover test --escalate` runs on another copy
- Then each exits 1 naming `used the implementer's model <model>`, no session starts, no packet is written and the ledger is unchanged
- layer: integration
- proof: exit codes, stderr, session calls, packet files and ledger events

### AC4: The fresh session is still required

- Given an issued recovery packet of the same blocked spec
- When `submit` receives a passing result without a new commit, and on another copy a result with a commit but another model
- Then each exits 1 with its text from the domain rules and the ledger bytes do not change
- layer: integration
- proof: exit codes, stderr and ledger bytes

### AC5: Escalation may reuse an earlier validator model

- Given the same blocked spec and a `models.yaml` whose `tiers.large` is the round 1 validator model
- When `next --recover test --escalate` runs
- Then it exits 0 with a packet on that model that has `escalated` true
- layer: integration
- proof: exit code and packet

### AC6: The round limit still holds

- Given a spec blocked again by a rejected round 2 that ran as a test recovery on the same model
- When `drive --recover test` runs
- Then it exits 1 with a message that contains `is not converging`, no session starts and the ledger is unchanged
- layer: integration
- proof: exit code, stderr, session calls and ledger events

## Contracts and interfaces

- `schemas/packet.v1.json`, `schemas/result.v1.json` and `schemas/ledger-event.v1.json` do not change. No new flag.
- Test harness: the validator reads and imports `tests/acceptance/SPEC-033/support.ts` and the support files it re-exports (`tests/acceptance/SPEC-029/support.ts`, `tests/acceptance/SPEC-018/support.ts`). They are acceptance code, not the implementation, so R-19 allows it. They give isolated approved checkouts (`openFixture`), `next` and `submit` (`nextPacket`, `submit`), fake sessions (`fakeLaunchers`), a fake GitHub (`recordingTransport`) and an in-process `drive`. Every criterion is testable with them, so none is deferred.

## Expected files

- `docs/drive.md`, `docs/workflow.md`, `docs/contracts.md`
- `src/workflow/**`
- `tests/unit/workflow/**`
- `tests/integration/workflow/**`, `tests/integration/drive/**`
- `tests/acceptance/SPEC-058/**` (validator only)

## Non-goals

- No change to `models.yaml`, the refusals of `submit` or the round limit. The gate rerun is SPEC-059.

## Docs impact

`docs/drive.md`, `docs/workflow.md` and `docs/contracts.md`: a test recovery must differ from the implementer only.
