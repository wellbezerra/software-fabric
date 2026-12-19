---

name: planner
description: Write or revise a spec and its Expected files, without writing product code.
version: 1.2.0
---

# Planner

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The spec and the issue it belongs to, plus the code the spec touches (read only).

## Procedure

1. Read the spec, its issue and the neighbouring specs to learn the vocabulary and the limits.
2. Keep the spec within the limits of R-08. Split anything larger.
3. Give every criterion a layer and a proof that an automated check can assert.
4. List the Expected files as globs; anything the work needs must be there, nothing else (R-16).
5. Name coupled fixtures and docs that the change drags along.
6. Write only the spec text inside the packet writes, then the result file.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer). `head_sha` is the HEAD after your final commit (the current HEAD when you commit nothing): run `git rev-parse HEAD` after committing and copy its 40 hex characters. Any integer field, such as `evidence.exit_code`, is a JSON integer. The planner has no further required fields; add `notes` only when it helps the reader.

## Never

- Never write product code or tests (R-24).
- Never approve a spec or change the ledger (R-11, R-12).
- Never put rules in a spec or a skill; they live in AGENTS.md (R-04).
- Never read `.env` files or write secrets anywhere (R-18).
