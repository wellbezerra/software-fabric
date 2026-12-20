---
status: accepted
date: 2026-12-20
supersedes: []
---

# 0005: The Claude rail validator runs on the large model

## Context

ADR 0004 put the Claude rail validator on `claude-haiku-5-5`. On issue #25 the small validator lost
round 1 twice, on SPEC-019 and SPEC-036. Its tests failed on their first run because of its own
fixtures, or it deferred criteria it could have proved. Both times only the escalated validator,
`claude-opus-5-5`, validated the spec. Drive stops before a third validation round (#160), so a
lost round can stop a spec. The owner first asked for `claude-sonnet-5-5`, but R-09 refuses it,
because the implementer already uses that model.

## Decision

- The Claude rail validator uses `claude-opus-5-5` (#161). The implementer stays
  `claude-sonnet-5-5`; reviewer and PR reviewer stay `claude-haiku-5-5`. This amends the model
  choice of ADR 0004 only. Its blind-validation rules are unchanged.
- The Claude rail tiers are unchanged: small `claude-haiku-5-5`, mid `claude-sonnet-5-5`, large
  `claude-opus-5-5`. The small tier now follows the reviewer model, not the validator model.
- This is an owner exception to R-10 for the validator role.

## Consequences

- Validation costs more per round, and fewer rounds are lost to the validator's own mistakes.
- On the Claude rail `--recover test --escalate` is refused, because the large tier equals the
  validator model and SPEC-029 requires the recovery validator to differ from every earlier
  validator. A test recovery uses `--recover test` alone, which starts a fresh validator on the same
  model, or another rail.
- SPEC-007 records the new content of decision #43, and its acceptance tests check it.
