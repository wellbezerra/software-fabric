---
status: accepted
date: 2026-12-22
supersedes: [0007]
---

# 0008: Opus 5.6 plans and Opus 5.5 validates on the Claude rail

## Context

ADR 0007 opened a temporary window with `claude-haiku-5-5` as the Claude rail validator, so that
SPEC-055 and SPEC-049 could recover. SPEC-055 was then cancelled (#231). In the window Haiku
validated three rounds (SPEC-047 round 1, SPEC-056 rounds 1 and 2) and none ended green: it deferred
criteria or failed them on its own test mistakes. Two of those specs were outside the window's scope.

## Decision

- The Claude rail validator is `claude-opus-5-5`, without fallbacks. The window of ADR 0007 is
  closed and no Claude rail role or tier uses `claude-haiku-5-5`.
- The Claude rail planner is `claude-opus-5-6`, and `tiers.large` follows the planner.
- The implementer stays `claude-sonnet-5-5`; reviewer and PR reviewer stay `claude-opus-5-5`; the
  OpenAI rail is unchanged (#234).

## Consequences

- Specs are written by one Opus model and validated by another.
- `tiers.large` differs from the validator, so `--recover test --escalate` has an independent model
  on the Claude rail. It stays the owner's choice.
- SPEC-007 records the new content of decision #43, and its acceptance tests check it.
