---
status: accepted
date: 2026-12-18
supersedes: []
---

# 0004: Model routing per role and strict blind validation

## Context

The factory runs on more than one LLM provider and separates planning, implementation and blind
validation. In SPEC-004 the orchestrator fixed code itself and recorded the deviation only after
validation, which showed that the rules on who writes code, when a deviation is recorded and what
the validator returns were missing.

## Decision

- Roles do not depend on a provider. The active rail picks the model, and model IDs come from
  configuration (`models.yaml`, SPEC-007), never from code. Claude rail: planner and orchestrator
  `claude-opus-5-5`, implementer `claude-sonnet-5-5`, validator and PR reviewer `claude-haiku-5-5`.
  The OpenAI rail is defined in the owner's decision and checked by SPEC-016.
- The planner and the orchestrator never write final code and never touch the acceptance suite. A
  code fix always goes back to the implementer.
- The validator runs in a clean context with no history from the implementer. It writes acceptance
  tests from the spec alone and never reads the implementation (R-19); it runs them against the
  final code.
- The implementer cannot change `tests/acceptance/**`. A deviation from the plan is recorded before
  the validator runs.
- The validator returns a structured result: status per acceptance criterion, duration, and for
  each failure the command and output that reproduce it. A delivery needs one full round green on
  its first run; after a failure, an implementation bug goes back to the implementer, a test bug to
  a fresh validator, and the whole suite runs again.

## Consequences

- SPEC-005 adds the schema of the validator result; SPEC-007 adds `models.yaml`, the independence
  rule, the protected acceptance suite and the updated roles in `AGENTS.md`.
- Until then the orchestrator applies these rules by hand.
