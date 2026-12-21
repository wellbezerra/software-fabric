---
id: SPEC-048
title: "Update a spec branch that conflicts with develop"
milestone: M3
issue: 120
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-008, SPEC-011, SPEC-018]
deferred_proofs: []
budget: default
---

# SPEC-048: Update a spec branch that conflicts with develop

## Objective

Drive updates a spec branch that no longer merges cleanly into develop through a recorded, checked merge of develop, which returns the spec to PR review without a new validation round.

## Context

Issue #120. A conflicting PR gets no pull_request workflow, so `factory merge` refuses on the missing `gate` check, and no role or ledger path lets a spec branch take develop.

## Domain rules

- Before each `publish` and `merge` step, drive reads develop's head D with the transport's `branchHead('develop')` and test-merges D into the spec HEAD in a temporary location; the spec checkout never changes. No remote develop (null) or a clean merge changes nothing.
- D missing locally: stop with `develop head <D> is not in the local repository; fetch develop`. Drive never fetches.
- Conflicting files are the paths git leaves unmerged. One outside the spec's Expected files: stop with `SPEC-NNN conflicts with develop <D> outside its Expected files: <paths>; the owner decides the scope`. Every stop exits 1 with no session, push, merge or ledger event.
- Otherwise the factory appends `reviewing` or `awaiting_merge` to `implementing` (role `planner`, model and tool `factory`, `sha` the head) with `update` `{develop_sha: D, files}` (sorted) and prints step `update`.
- In that state, even after a budget raise, the implementer packet carries the `update`, `base_sha` HEAD and writes only the `update` files. Task: merge D, resolve the files, commit the merge with a Conventional Commits message, run gate:fast; wider fixes report BLOCKED. The round limit never stops an update, which never starts or counts a validation round.
- The implementer skill allows `git merge` of the recorded develop SHA only in an update packet; it never merges a pull request. AGENTS.md Roles: the implementer "never merges a pull request".
- A READY update delivery is a merge commit with parents `base_sha` then D; a BLOCKED one leaves HEAD at `base_sha` and a clean checkout. Outside the writes, every path at HEAD (presence included) equals git's automatic merge of the parents; `tests/acceptance/SPEC-NNN` equals the first parent's; no deviations. `run` and `submit` refuse a violation before any gate or ledger write, with a message starting `update delivery`.
- The factory runs gate:full at HEAD and appends `implementing` to `reviewing` (exit 0 and READY) or `blocked`, with gate:full, exit code, `sha`, `update` and the last full-gate round. A blocked update recovers only with `--recover implementation`, whose delivery starts a counted validation round.
- Trade-off: `implementing` to `reviewing` without a validator session is allowed only for an update whose merge commit passes the parent check and whose gate:full, with the existing acceptance suite, is green at the new head. `publish` and `merge` accept that head only with this evidence and a PR review on that exact head; any other head still needs validation at HEAD. Independence (R-09) also covers each update implementer.
- Ledger verification refuses an update transition from another state or role, and a `reviewing` outcome that is not a merge of its `sha` and D. `reviewing` to `implementing` without `update` still needs CHANGES_REQUESTED.
- Unchanged: budget, approval digest, first-run evidence, gates, CLI flags, `publishSpec`, `mergeSpec` and `DeliveryTransport` methods.

## Acceptance criteria

### AC1: A clean branch changes nothing

- Given an approved spec with develop advanced on other files, and separately no remote develop
- When drive runs it
- Then the steps are implementer, validator, publish, pr-reviewer, merge, and no event carries `update`
- layer: integration
- proof: step lines and ledger

### AC2: A conflict records an update

- Given a spec in `reviewing`, and separately in `awaiting_merge` with an open PR, whose branch and D change the same lines of an Expected file
- When drive reaches publish or merge
- Then before any push or merge it prints step `update` with `state_after` `implementing` and appends the event with D and the file, leaving the spec checkout unchanged
- layer: integration
- proof: transport calls, ledger event, git HEAD, index and status

### AC3: The update session gets a marked packet

- Given that event, with two full-gate rounds recorded
- When drive continues
- Then the implementer packet has the `update`, `base_sha` the reviewed head and writes the `update` files, and the prompt names D, the files and the task
- layer: integration
- proof: packet fields, prompt text and launch count

### AC4: Out-of-scope or missing develop stops

- Given a conflict on a path outside Expected files, and separately a D missing from the local repository
- When drive reaches publish
- Then it exits 1 with the stated message
- layer: integration
- proof: stderr, zero launches and pushes, unchanged ledger

### AC5: The delivery is checked against its parents

- Given an update packet
- When the delivery is not a merge of `base_sha` and D, reverts or adds a change outside the writes, changes the acceptance suite, declares a deviation, has a merge message that is not Conventional Commits, or is BLOCKED with HEAD moved or a merge in progress
- Then each is refused before any gate or ledger write, and a merge resolving only the files is accepted
- layer: integration
- proof: exit code, message and unchanged ledger per case

### AC6: A green update returns to review

- Given an accepted READY update at merge commit M
- When drive continues
- Then gate:full runs at M, `reviewing` keeps the earlier round, and drive pushes M to the same PR, reviews and merges M with no validator session
- layer: integration
- proof: ledger, rounds, launches per role, SHAs pushed, reviewed and merged

### AC7: A red update blocks for implementation

- Given an update delivery whose gate:full fails, and separately a BLOCKED result at `base_sha`
- When it is recorded
- Then the spec is `blocked` from `implementing`, drive stops with exit 1, and `--recover implementation` leads to the next counted validation round
- layer: integration
- proof: ledger, exit codes and recovery round

### AC8: Evidence and verification hold

- Given validation on head V and a green update at M
- When publish, merge, PR review and ledger verification run
- Then M is accepted; a PR reviewer on an update implementer's model, a commit after M or a forged update event is refused
- layer: integration
- proof: exit code and error per case

## Contracts and interfaces

- `schemas/ledger-event.v1.json` and `schemas/packet.v1.json` gain optional `update`: `develop_sha` (40 hex) and `files` (non-empty). Update outcomes are exempt from the gate:fast and VALIDATED rules.
- Drive step `update` (role `orchestrator`, tool `factory`).

## Expected files

- `docs/specs/SPEC-048-update-conflicting-branch.md`, `docs/drive.md`, `docs/workflow.md`, `docs/delivery.md`, `docs/contracts.md`, `docs/run.md`, `docs/skills.md`
- `AGENTS.md`, `skills/implementer/SKILL.md`, `tests/unit/skills/**`, `tests/integration/skills/**`
- `schemas/ledger-event.v1.json`, `schemas/packet.v1.json`
- `src/drive/**`, `src/workflow/**`, `src/ledger/**`, `src/run/**`, `src/github/**`
- `tests/unit/drive/**`, `tests/unit/workflow/**`, `tests/unit/ledger/**`, `tests/unit/run/**`, `tests/unit/github/**`, `tests/unit/contracts/**`
- `tests/integration/drive/**`, `tests/integration/workflow/**`, `tests/integration/ledger/**`, `tests/integration/run/**`, `tests/integration/github/**`, `tests/integration/contracts/**`, `tests/helpers/**`
- `tests/acceptance/SPEC-048/**` (validator only)

## Non-goals

- Updating a `blocked` spec: it is updated when it next reaches `reviewing`. Checks in `factory publish`, `merge` or `status` run directly.

## Docs impact

Each listed doc describes its part of the update.
