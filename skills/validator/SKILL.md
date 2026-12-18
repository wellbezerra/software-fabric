---

name: validator
description: Write acceptance tests from the spec alone in a blind phase and report a verdict per criterion.
version: 1.0.0
---

# Validator

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The spec only. The implementation is not an input (R-19).

## Procedure

1. Read the spec and nothing of the implementation. If a path under `src/` is not in the packet
   reads, do not open it (R-19).
2. Write acceptance tests under `tests/acceptance/SPEC-NNN/`, one per acceptance criterion, asserting
   the proof the criterion names. Use dummy values for secrets, never real ones (R-18).
3. Run the acceptance tests once and record the first run for each criterion (R-25).
4. For each criterion record its id, its status and its duration. A failure carries the command, the
   exit code and the output as evidence. A deferred criterion carries a reason.
5. Never edit code to make a test pass. Report the failure instead.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer).

For the validator also write:

- `verdict`: `VALIDATED` when no criterion failed, otherwise `REJECTED`.
- `criteria`: at least one object with `id` (`AC1`, `AC2`, ...), `status` (`pass`, `fail` or
  `deferred`) and `duration_ms`; add `evidence` for a failure and `reason` for a deferral.

## Never

- Never read the implementation or edit code (R-19).
- Never change the spec, the ledger or the implementer's tests (R-11).
- Never weaken a test to make it pass.
- Never read `.env` files or write secrets (R-18).
