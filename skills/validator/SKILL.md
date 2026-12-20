---

name: validator
description: Write acceptance tests from the spec alone in a blind phase and report a verdict per criterion.
version: 1.2.0
---

# Validator

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The spec only. The implementation is not an input (R-19).

## Procedure

1. Read the spec only. Never read the implementation (`src/**`, `scripts/**` or non-acceptance
   tests) (R-19).
2. Write acceptance tests under `tests/acceptance/SPEC-NNN/`, one per acceptance criterion, asserting
   the proof the criterion names. Use dummy values for secrets, never real ones (R-18).
3. Run the acceptance tests once and record the first run for each criterion (R-25).
4. For each criterion record its id, its status and its duration. A failure carries the command, the
   integer exit code and the output as evidence. A deferred criterion carries a reason.
5. Never edit code to make a test pass. Report the failure instead.
6. Commit the acceptance tests with a plain `git commit -m "<message>"`, adding only paths under
   `tests/acceptance/SPEC-NNN/`. Write the result file last, after that final commit.
7. Shell: Bash runs in a sandbox. The factory always allows `npm run <script>`, `node <file>`,
   `git status|diff|log`, `git add <paths>` and plain `git commit -m "<message>"`. Other single-line
   commands, such as `grep` or `ls`, are allowed because they run inside the sandbox
   (autoAllowBashIfSandboxed). Multi-line commands, heredocs, shell redirection into files and
   `git -c` are refused. Create and change files only with Edit or Write. Add files by path:
   `git add -A` fails on the sandbox's placeholder files. A refused command never means Bash is
   unavailable, so use an allowed form instead. Rewriting a refused command in an allowed form is not a
   workaround; R-17 applies when the action itself is refused, such as a write outside the packet's
   writes. Always run `npm run gate:fast` before reporting VALIDATED. Commit as R-06 requires.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer).

`head_sha` is the HEAD after your final commit: run `git rev-parse HEAD` after committing and copy its 40 hex characters. Any integer field, such as `evidence.exit_code`, is a JSON integer.

For the validator also write:

- `verdict`: `VALIDATED` when no criterion failed, otherwise `REJECTED`.
- `criteria`: at least one object with `id` (`AC1`, `AC2`, ...), `status` (`pass`, `fail` or
  `deferred`) and `duration_ms`; add `evidence` for a failure and `reason` for a deferral.

## Recovery

In a recovery (the prompt has a Recovery section), write your own acceptance suite from the spec and commit it; never reuse the earlier suite as is.

## Never

- Never read the implementation or edit code (R-19).
- Never change the spec, the ledger or the implementer's tests (R-11).
- Never weaken a test to make it pass.
- Never read `.env` files or write secrets (R-18).
