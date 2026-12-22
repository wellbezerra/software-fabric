---
status: superseded
date: 2026-12-21
supersedes: []
---

# 0007: Haiku validates only test recoveries on the Claude rail

## Context

ADR 0006 keeps the Claude rail on `claude-opus-5-5` and `claude-sonnet-5-5`. A test recovery needs
a validator independent of the round it recovers (#163, SPEC-055) and of the implementer (R-09).
On the Claude rail, once `claude-opus-5-5` has validated a round, no such model remains:
`claude-sonnet-5-5` is the implementer, and `tiers.large` is `claude-opus-5-5`. A test defect in
a Claude rail round could then only be cleared by replacing the spec (#222). ADR 0005 moved the ordinary validator off
`claude-haiku-5-5` after it lost round 1 twice on #25; that stays. The owner allowed
`claude-haiku-5-5` for recovery validation only, where it checks a suite another model already
rejected, and ADR 0006's statement that no Claude rail role depends on it still holds for
primary models.

## Decision

- The Claude rail validator lists `fallbacks: [claude-haiku-5-5]` in `models.yaml`. A validator's
  fallbacks are the candidates for an independent recovery validator, in order, after its primary
  model; they never validate an ordinary round.
- No other Claude rail role or tier uses `claude-haiku-5-5`. Planner, implementer, reviewer, PR
  reviewer and the tiers stay as ADR 0006 sets them.
- R-09 still applies: `claude-haiku-5-5` is not an implementer model.

## Consequences

- With SPEC-055, a Claude rail test recovery after an Opus round is validated by
  `claude-haiku-5-5`; a further recovery is refused by the round limit and the model list.
- Before SPEC-055 merges, fallbacks have no runtime effect beyond the R-09 independence check.
- This narrows ADR 0006: Haiku returns only for this role, by owner decision.

## Temporary window (2026-12-22)

- By owner decision, the Claude rail validator is temporarily `claude-haiku-5-5` (no fallbacks), so
  SPEC-055 and SPEC-049 can recover with a validator independent of the earlier Opus one.
- Only those two recoveries run during the window. Ordinary validation of other specs waits.
- A follow-up change restores `claude-opus-5-5` with `fallbacks: [claude-haiku-5-5]` once SPEC-055
  merges.
- `--escalate` is still an owner stop.
