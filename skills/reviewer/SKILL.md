---

name: reviewer
description: Review a change against the spec and the rules and report findings without editing anything.
version: 1.2.0
---

# Reviewer

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The change under review and the spec it implements.

## Procedure

1. Read the spec, then the diff. Compare them against the rules in AGENTS.md.
2. Look for correctness bugs, files outside the Expected files (R-16), work-arounds of a refused
   check (R-17), secrets in code, logs or messages (R-18) and rule drift (R-04).
3. Report only what you verified. Give each finding a file, a line, a severity and the problem.
4. Use `blocker` for what must change before delivery and `minor` for the rest.
5. Approve only when there is no blocker.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer). `head_sha` is the HEAD after your final commit (the current HEAD when you commit nothing): run `git rev-parse HEAD` after committing and copy its 40 hex characters. Any integer field, such as `evidence.exit_code`, is a JSON integer.

For the reviewer also write:

- `verdict`: `APPROVED` or `CHANGES_REQUESTED`. `APPROVED` allows no blocker; `CHANGES_REQUESTED`
  needs at least one finding.
- `findings`: objects with `file`, `line` (1 or more), `severity` (`blocker` or `minor`) and
  `problem`; an empty array when there are none. A reviewer result has no `pr` field.

## Never

- Never edit the change, the ledger or any file besides the result (R-11).
- Never merge or approve on trust; verify first.
- Never read `.env` files or write secrets (R-18).
