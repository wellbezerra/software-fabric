# software-fabric

A software factory where AI agents take a spec from draft to a merged change, governed by code
instead of prompts: a deterministic `factory` CLI owns the spec state machine, agents only hand in
schema-validated results, and the owner releases only the critical gates.
Status: M0 (foundation). The plan lives in the owner's vault
(`1-Projects/software-factory/2026-12-18-plano-software-factory-v2.md`).

## Rules and decisions

All rules live in [`AGENTS.md`](AGENTS.md), the single source for every AI tool (`CLAUDE.md` only
imports it). Each rule says how it is enforced. Architectural decisions are in
[`docs/adr/`](docs/adr/).

## Branches

- `develop`: every spec lands here first, merged by the factory once validation and PR review approve.
- `main`: production. It only receives release batches from `develop` (or hotfixes), reviewed by the owner.

## Gates

Install exactly what the lockfile says, then run a gate. Node 24 or later is required
(`.nvmrc`, `engines.node` and `engine-strict`).

```sh
npm ci
npm run gate:fast   # lint + docs check + type check + unit tests
npm run gate:full   # gate:fast, then integration tests, then acceptance tests
```

- `gate:fast` runs `lint` (Biome check with warnings as errors, which also bans `.only`, `.skip`
  and `@ts-ignore`), then `check:docs` (`AGENTS.md` rules table, tool adapters and ADRs; prints
  `<file>:<line>: <problem>` and exits 1 on drift), then `typecheck` (`tsc --noEmit`), then the unit tests.
- Both stop at the first failing step and exit non-zero. `npm run format` rewrites formatting
  locally and is not a gate.

Test layers and the time limit per case:

| Layer       | Folder                      | Limit |
| ----------- | --------------------------- | ----- |
| unit        | `tests/unit`                | 1 s   |
| integration | `tests/integration`         | 10 s  |
| acceptance  | `tests/acceptance/SPEC-NNN` | 10 s  |

## Reference

- [Git hooks](docs/hooks.md)
- [CI and releases](docs/releases.md)
- [Contracts, specs, models and ledger verification](docs/contracts.md)
- [Local workflow](docs/workflow.md)
- [Run an assignment headless](docs/run.md)
- [Drive a spec to develop](docs/drive.md)
- [Role skills](docs/skills.md)
- [Cost ceiling](docs/budget.md)
- [Deliver a validated spec](docs/delivery.md)
- [Synchronize Project #6](docs/project-sync.md)

## Context

`node scripts/factory.ts context SPEC-NNN [--fields field,field]` prints the latest verified state of a spec as one JSON line. See `docs/contracts.md`.
