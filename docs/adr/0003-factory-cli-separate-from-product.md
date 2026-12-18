---
status: accepted
date: 2026-12-18
supersedes: []
---

# 0003: The factory is an installable CLI separate from the product

## Context

Mixing the factory's code with the product's makes the factory depend on what it builds, and lets
agent behavior leak into the control flow.

## Decision

The factory is an installable CLI, `factory`, in its own repository and versioned apart from any
product. The orchestrator is code, not an agent: it decides state transitions, runs gates and
merges. Agents are workers that the orchestrator calls and whose results it validates.

## Consequences

- A product repository installs the factory and keeps only its specs and configuration.
- The orchestrator is testable and reproducible without a model.
- Agents cannot change process state, because they do not hold the state machine.
