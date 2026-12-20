---
id: SPEC-015
title: Enforce a cost ceiling per spec
milestone: M3
issue: 19
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-014]
deferred_proofs: []
budget: default
---

# SPEC-015: Enforce a cost ceiling per spec

## Objective

Block a spec when its measured run cost reaches its ceiling, and resume it only after a signed owner raise.

## Context

M3, issue #19. Decision D5 sets a cost ceiling per spec, and rule R-14 is `planned: SPEC-015`. The cost comes from the SPEC-014 run records.

## Domain rules

- The base ceiling in USD comes from the spec's front matter `budget` when it is a number. With `budget: default`, it comes from `factory.yaml` `budgets.<kind>.<risk>`. If that key is absent, the built-in defaults apply: factory 5, 10 and 20 for low, medium and high, and product 3, 6 and 12.
- The effective ceiling is the base ceiling plus the sum of the owner raises recorded in the ledger. Spend is the sum of `cost_usd` over the spec's run records in `.factory/runs/SPEC-NNN/`. A record without a numeric cost counts as zero, and the budget report flags it as unmeasured.
- `factory run` refuses to start a session when spend has already reached the effective ceiling.
- After a session, when spend reaches the effective ceiling, the factory records a `blocked` ledger event with `failure: budget`. The event carries spend and ceiling. It applies from `implementing`, `validating` or `reviewing`, and the run exits 1.
- A spec blocked for budget leaves that state only through `factory raise SPEC-NNN`. The owner signs a `budget.v1` challenge from `factory raise-challenge SPEC-NNN --usd N`. The challenge holds spec, issue, ledger tip, current spend, current ceiling, the raise N > 0, a nonce and a 15-minute expiry. It is signed and verified the same way as the SPEC-010 approval tokens, with the same key and replay protection under the ledger lock.
- A verified raise records one ledger event that returns the spec to the state it was blocked from and stores the raise. A replayed, expired, mismatched or wrong-key token refuses without writing.
- `factory budget SPEC-NNN` prints the base ceiling, raises, effective ceiling, spend, unmeasured run count and remaining amount as JSON. It also works while the factory is disarmed.
- Exit 0 on completion, 1 on refusal, 2 on invalid usage. Diagnostics go to stderr.

## Acceptance criteria

### AC1: Ceiling resolution

- Given numeric budgets, budget default with and without factory.yaml budgets, and recorded raises
- When factory budget runs
- Then the base and effective ceilings follow the domain rules for every kind and risk
- layer: integration
- proof: assert printed JSON for each configuration in an isolated repository

### AC2: Spend accounting

- Given run records with costs, records without cost and files that are not run records
- When factory budget runs
- Then spend sums the numeric costs, counts unmeasured records and ignores other files
- layer: integration
- proof: assert printed JSON and exit codes

### AC3: Refusal before a session

- Given spend at or above the effective ceiling
- When factory run starts
- Then it exits 1 naming spend and ceiling, and no session starts
- layer: integration
- proof: assert captured launcher calls and command outcome

### AC4: Blocking after a session

- Given a session whose recorded cost makes spend reach the ceiling from implementing, validating or reviewing
- When the run finishes
- Then the ledger gains one blocked event with failure budget, spend and ceiling, verifies, and the run exits 1
- layer: integration
- proof: assert ledger events, ledger verification and command outcome

### AC5: Signed raise

- Given a spec blocked for budget and an owner token over the exact raise challenge
- When factory raise runs
- Then one event returns the spec to its previous state, the effective ceiling grows by N and runs can start again
- layer: integration
- proof: assert ledger events, factory budget output and a following run start

### AC6: Raise refusals

- Given an expired, replayed, wrong-key, wrong-spec or stale-tip token, or a spec that is not blocked for budget
- When factory raise runs
- Then it exits 1 with a specific diagnostic and the ledger bytes are unchanged
- layer: integration
- proof: assert exit codes, stderr and ledger bytes

### AC7: Ledger rules

- Given ledger histories with budget events
- When the ledger is verified
- Then a budget block from another state, a raise without a budget block, or a return to a state other than the blocked-from state is rejected
- layer: unit
- proof: assert verification results for valid and invalid histories

### AC8: Usage

- Given a malformed spec id, a missing or non-positive --usd, or unknown arguments
- When budget, raise-challenge or raise runs
- Then it exits 2 and names the problem
- layer: integration
- proof: assert exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts budget SPEC-NNN`, `raise-challenge SPEC-NNN --usd N` and `raise SPEC-NNN`. The token goes on stdin, as for approve.
- `schemas/ledger-event.v1.json` gains `failure: budget` and a raise event with `raise_usd`, `spend_usd` and `ceiling_usd`.
- AGENTS.md R-14 changes to `check: src/budget/index.ts`.

## Expected files

- `scripts/factory.ts`, `src/budget/**`, `src/run/**`, `src/ledger/**`, `src/approval/**`, `src/workflow/**`, `schemas/ledger-event.v1.json`, `schemas/examples/**`, `AGENTS.md`, `README.md`
- `tests/unit/budget/**`, `tests/integration/budget/**`, `tests/unit/ledger/**`, `tests/acceptance/SPEC-015/**` (validator only)

## Non-goals

- Pricing models for tools that report no cost. LangWatch dashboards.
- Token ceilings. Tokens are recorded by SPEC-014, but only USD is enforced.

## Docs impact

Document budgets configuration, the budget, raise-challenge and raise commands, and the block and resume flow in README.
