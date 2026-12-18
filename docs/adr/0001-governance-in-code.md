---
status: accepted
date: 2026-12-18
supersedes: []
---

# 0001: Governance in code

## Context

The previous template, `maestri-template-ts`, governed agents with prose: one rule lived in up to
seven places (role prompts, `CLAUDE.md`, `AGENTS.md`) and about twenty rules existed only as text.
Its ADRs 0003 and 0005 set that model. Prose rules drift, and nothing told us which ones were
actually enforced.

## Decision

The factory is governed by these principles:

1. Rules are checked by code. Each rule declares its enforcement: a check, a planned spec or a
   named judge.
2. The orchestrator is deterministic code and owns the spec state machine.
3. Agents never write state; they hand in results.
4. Contracts between parts are versioned JSON.
5. Isolation replaces shell interpretation of agent output.
6. The server (CI and branch protection) is the last barrier.
7. Tools are independent: `AGENTS.md` is the only rules source, and adapters hold none.
8. The owner acts only at critical gates: spec approval and production releases.
9. The factory is separate from the product it builds.
10. Simplicity wins, within explicit ceilings of cost and size.

## Consequences

- ADRs 0003 and 0005 of `maestri-template-ts` are replaced by this model.
- `npm run check:docs` refuses drift between `AGENTS.md`, adapters and ADRs.
- Rules without a check are visible as `planned` or `judgment` and can be converted one by one.
