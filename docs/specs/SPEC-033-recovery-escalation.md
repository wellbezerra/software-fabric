---
id: SPEC-033
title: "Escalate a test recovery to the large model"
milestone: M3
issue: 111
kind: factory
risk: low
protected_paths: []
flags: []
depends_on: [SPEC-029]
deferred_proofs: []
budget: default
---

# SPEC-033: Escalate a test recovery to the large model

## Objective

An owner-chosen option lets a test recovery use the rail's large tier model as its validator, so a spec blocked by a test bug can recover when the rail's validator model was already used.

## Context

M3, issue #111. SPEC-029 requires the recovery validator's model to differ from the implementer's and from every earlier validator's. On the claude rail, Sonnet implements and Haiku validates, so after one rejected validation no claude model is left; the openai rail cannot run the suites on Linux (#105). SPEC-032 (#87) is blocked this way. The owner decided on #111 to allow an explicit escalation to the rail's `tiers.large` model.

## Domain rules

- `factory next SPEC-NNN --recover test --escalate [--rail <rail>]` issues the recovery validator packet with the model of the selected rail's `tiers.large` in `models.yaml`, instead of the rail's validator model. The rail is unchanged.
- `--escalate` is accepted only together with `--recover test`. Any other use exits 2 and names the problem.
- The independence rule of SPEC-029 still applies to the escalated model: if it equals the implementer's model, `next` exits 1 naming the model and writes nothing. It may equal an earlier validator's model (#231, SPEC-058).
- The packet records `escalated: true`; submit accepts the result only with the packet's model, as for any packet.
- `factory drive SPEC-NNN --recover test --escalate` passes the option to the recovery step only. Later steps use the rail's normal models.
- Without `--escalate`, behaviour is unchanged.
- Exit codes are 0 on success, 1 on refusal and 2 on invalid usage. Diagnostics go to stderr.

## Acceptance criteria

### AC1: Escalated recovery packet

- Given a spec blocked by a rejected validation on the claude rail, where the implementer used the mid model and the validator the small model
- When next --recover test --escalate runs
- Then it issues a validator packet with the claude large tier model, acceptance-only writes and escalated true, and a delivery with that model submits as a normal test recovery
- layer: integration
- proof: assert packet fields, ledger events and command outcomes in an isolated repository

### AC2: Escalation refusals

- Given a large tier model equal to the implementer's model, then one equal to an earlier validator's model
- When next --recover test --escalate runs in each
- Then the first exits 1 naming the model with the ledger and packets unchanged, and the second issues its packet
- layer: integration
- proof: assert exit codes, stderr, ledger bytes and the packet directory

### AC3: Drive and usage

- Given a blocked spec with fake launchers and a fake GitHub transport, and the commands next --escalate without --recover and next --recover implementation --escalate
- When factory drive runs with --recover test --escalate, and each command runs
- Then drive starts the recovery validator on the large model and continues to merged, and each command exits 2 naming the problem
- layer: integration
- proof: assert launcher calls, step lines, ledger events, exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts next SPEC-NNN --recover test --escalate [--rail <rail>]`.
- `node scripts/factory.ts drive SPEC-NNN --recover test --escalate [--rail <role>=<rail>]...`.
- `schemas/packet.v1.json` gains an optional boolean `escalated`.

## Expected files

- `scripts/factory.ts`, `src/workflow/**`, `src/drive/**`, `schemas/packet.v1.json`, `docs/*.md`
- `tests/unit/workflow/**`, `tests/unit/drive/**`, `tests/integration/workflow/**`, `tests/integration/drive/**`, `tests/acceptance/SPEC-033/**` (validator only)

## Non-goals

- Escalating implementer, reviewer or ordinary validator steps.
- Choosing escalation automatically.
- Fixing the Codex sandbox (#105).

## Docs impact

Document `--escalate` in docs/workflow.md and docs/drive.md.
