---
status: accepted
date: 2026-12-21
supersedes: []
---

# 0006: The Claude rail runs only on Opus and Sonnet

## Context

ADR 0005 left the Claude rail reviewer, PR reviewer and small tier on `claude-haiku-5-5`. The owner
decided that, for now, the factory uses only `claude-opus-5-5` and `claude-sonnet-5-5` (#201).
R-09 requires every independent role (validator, reviewer, PR reviewer) to differ from the
implementer, which is `claude-sonnet-5-5`.

## Decision

- The Claude rail reviewer and PR reviewer use `claude-opus-5-5`. `claude-sonnet-5-5` is refused by
  R-09.
- The Claude rail small tier uses `claude-sonnet-5-5`; mid stays `claude-sonnet-5-5` and large stays
  `claude-opus-5-5`. Search and inventory tasks therefore run on `claude-sonnet-5-5`.
- Planner, implementer and validator are unchanged, and so is the OpenAI rail.
- This is an owner exception to R-10 for the reviewer roles and the small tier. ADR 0004's
  blind-validation rules are unchanged.

## Consequences

- Reviews and small tasks cost more; no Claude rail role depends on `claude-haiku-5-5`.
- On the Claude rail every independent role shares `claude-opus-5-5`. Independence from the
  implementer holds; `--escalate` stays refused there, as ADR 0005 records.
- SPEC-007 records the new content of decision #43, and its acceptance tests check it.
