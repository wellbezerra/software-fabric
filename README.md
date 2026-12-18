# software-fabric

A software factory where AI agents take a spec from draft to a merged change, governed by code
instead of prompts: a deterministic `factory` CLI owns the spec state machine, agents only hand in
schema-validated results, and the owner releases only the critical gates.

Status: M0 (foundation). The plan lives in the owner's vault
(`1-Projects/software-factory/2026-12-18-plano-software-factory-v2.md`).

## Branches

- `develop`: every spec lands here first, merged by the factory once validation and PR review approve.
- `main`: production. It only receives release batches from `develop` (or hotfixes), reviewed by the owner.
