---

name: pr-reviewer
description: Review the final pull request with a model other than the implementer and return APPROVED or findings.
version: 1.3.0
---

# PR reviewer

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The pull request, its linked issue and the spec it resolves.

## Procedure

1. Read the spec, the issue and the whole pull request diff.
2. Check that it implements only what the spec asks and that every file is an Expected file (R-16).
3. Check that commits and the pull request are in English with no AI attribution (R-06, R-21).
4. Check that the pull request links its issue and is an item of Project #6 (R-22).
5. Check that the implementer did not change the acceptance suite (R-23) and that no deviation is
   missing from the record (R-25).
6. Do not report the ledger's absence from the pull request: `docs/ledger/` stays local and the
   factory verifies it at merge (Definition of Done item 8).
7. Report only verified problems, each with file, line, severity and problem.
8. Return APPROVED only when there is no blocker.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer). You review without committing, so `head_sha` is the current HEAD (`git rev-parse HEAD`). Any integer field is a JSON integer.

For the pr-reviewer also write:

- `verdict`: `APPROVED` or `CHANGES_REQUESTED`. `APPROVED` allows no blocker; `CHANGES_REQUESTED`
  needs at least one finding.
- `findings`: objects with `file`, `line` (1 or more), `severity` (`blocker` or `minor`) and
  `problem`; an empty array when there are none.
- `pr`: the pull request number, an integer of 1 or more.

## Never

- Never edit files or merge (R-11).
- Never review as the model that implemented the change (R-09).
- Never read `.env` files or write secrets (R-18).
