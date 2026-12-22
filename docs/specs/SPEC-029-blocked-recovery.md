---
id: SPEC-029
title: "Recover a blocked spec"
milestone: M3
issue: 96
kind: factory
risk: medium
protected_paths: []
flags: []
depends_on: [SPEC-018]
deferred_proofs: []
budget: default
---

# SPEC-029: Recover a blocked spec

## Objective

A blocked spec resumes through the factory's own assignments, as a test-bug correction by a fresh validator or as an implementation correction, and `factory drive` can run that recovery.

## Context

M3, issue #96, split from #85. The ledger already allows `blocked → validating` (failure `test`, a changed HEAD and a fresh validator assignment) and `blocked → implementing`. No command performs either transition, so any rejected validation stops `factory drive` for good. This blocks SPEC-028 (#87) and the M3 exit criterion (#17).

## Domain rules

- `factory next SPEC-NNN --recover test|implementation [--rail <rail>]` is the only way to start a recovery. It is accepted only in `blocked` and refused for a budget block, which only an owner raise recovers.
- The recovery class must match the block: a block already classified `test` or `implementation` accepts only that class. An unclassified block from `validating` accepts either class. A block from `implementing` accepts only `implementation`.
- `--recover test` issues a validator packet whose writes are only `tests/acceptance/SPEC-NNN/**`. Its model must differ from the implementer's; it may equal an earlier validator's (#231, SPEC-058). `--recover implementation` issues an implementer packet with the spec's Expected files.
- Submitting a recovery result appends exactly two ledger events in one locked operation. The first is the recovery transition (`blocked → validating` with the new validator assignment and the delivered HEAD, or `blocked → implementing`). The second is the normal outcome of that result with its gate. If the second cannot be written, neither is.
- A test recovery needs a delivery that changes only the acceptance directory and moves HEAD. An implementation recovery follows the normal implementer write checks. The validation round advances as the ledger already defines.
- Without `--recover`, `next` and `submit` keep refusing in `blocked`. `next` refuses `--recover` in any other state.
- `factory drive SPEC-NNN --recover test|implementation` runs one recovery step from `blocked` and then continues the loop. Without the option, drive keeps stopping at `blocked`. It never chooses a class by itself.
- Exit codes are 0 on success, 1 on refusal and 2 on invalid usage. Diagnostics go to stderr.

## Acceptance criteria

### AC1: Test recovery

- Given a spec blocked by a rejected validation
- When next --recover test runs, a fresh validator delivers an acceptance-only commit and submit runs
- Then the ledger gains blocked to validating and the gate outcome in one write, with the new assignment, the new HEAD and the next round
- layer: integration
- proof: assert packet fields, ledger events and command outcomes in an isolated repository

### AC2: Implementation recovery

- Given a spec blocked from implementing and another blocked by a validation classified implementation
- When next --recover implementation runs and a corrected implementation is submitted
- Then the ledger gains blocked to implementing and the fast gate outcome in one write
- layer: integration
- proof: assert ledger events and command outcomes

### AC3: Class and state refusals

- Given a budget block, a block classified test with --recover implementation, a block from implementing with --recover test, and a spec that is not blocked
- When next --recover runs
- Then each exits 1 naming the reason and the ledger is unchanged
- layer: integration
- proof: assert exit codes, stderr and ledger bytes

### AC4: Independent recovery validator

- Given a test recovery
- When the packet is issued with the implementer's model, or the result submitted with a model other than its packet's
- Then it refuses and the ledger is unchanged
- layer: integration
- proof: assert command outcome and ledger bytes

### AC5: Recovery delivery limits

- Given a test recovery result whose commit touches a file outside the acceptance directory, or leaves HEAD unchanged
- When submit runs
- Then it exits 1 and appends nothing
- layer: integration
- proof: assert exit code and ledger bytes

### AC6: Drive recovery

- Given a blocked spec, fake launchers and a fake GitHub transport
- When factory drive runs with --recover test, and again without the option
- Then the first run recovers and continues to merged, and the second stops at blocked with exit 1 and starts no session
- layer: integration
- proof: assert step lines, launcher calls and ledger events

### AC7: Usage

- Given an unknown recovery class or --recover without a value
- When next or drive runs
- Then it exits 2 and names the problem
- layer: integration
- proof: assert exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts next SPEC-NNN --recover test|implementation [--rail <rail>]`.
- `node scripts/factory.ts drive SPEC-NNN --recover test|implementation [--rail <role>=<rail>]...`.
- The packet records the recovery class. `schemas/packet.v1.json` gains an optional `recover` field.

## Expected files

- `scripts/factory.ts`, `src/workflow/**`, `src/ledger/**`, `src/drive/**`, `schemas/packet.v1.json`, `docs/*.md`
- `tests/unit/workflow/**`, `tests/unit/ledger/**`, `tests/unit/drive/**`, `tests/integration/workflow/**`, `tests/integration/ledger/**`, `tests/integration/drive/**`, `tests/acceptance/SPEC-029/**` (validator only)

## Non-goals

- Choosing a recovery class automatically.
- Budget recovery, which stays with the owner raise.

## Docs impact

Document recovery in docs/workflow.md and docs/drive.md.
