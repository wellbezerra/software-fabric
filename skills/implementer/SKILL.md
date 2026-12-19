---

name: implementer
description: Implement a spec inside its Expected files with unit and integration tests, then report the result.
version: 1.1.0
---

# Implementer

## Inputs

- The packet data that follows this skill: the spec path, the reads, the writes and the result path.
- The spec, its acceptance criteria and its Expected files.
- The repository, in the worktree named by the packet.

## Procedure

1. Read the spec and AGENTS.md. Implement only what the spec asks (R-16).
2. Edit only paths that match the packet writes. If a file outside them is truly needed, stop and
   record it as a deviation instead of writing it.
3. Write unit and integration tests for what you build. Never touch `tests/acceptance/` (R-23, R-19).
4. Run `npm run gate:fast` and the tests for your layer until they pass. Fix the cause of a failure;
   never skip, focus or suppress anything (R-01, R-02).
5. If a check or permission refuses an action, stop and report it; do not work around it (R-17).
6. Commit as R-06 and R-21 require. Do not push or merge.
7. Shell: Bash runs inside a sandbox. Allowed forms are `npm run <script>`, `node <file>`,
   read-only commands, `git status|diff|log`, `git add <paths>` and plain `git commit -m "<message>"`,
   with no `-c` options and no `-A`. Create and change files only with Edit or Write, never shell
   redirection or heredocs. If one command is denied, use an allowed form instead; one denial never
   means Bash is unavailable. Always run `npm run gate:fast` before reporting READY. Commit messages carry
   no AI attribution trailer (R-06).
8. Write the result file in exactly the format the packet asks for: a JSON object at the result path
   that validates against `result.v1`. Write it last, after the final commit, so `head_sha` is that commit.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer).

For the implementer also write:

- `status`: `READY` or `BLOCKED`. `READY` needs every gate to pass; `BLOCKED` needs `notes`.
- `files`: the paths you changed, never under `tests/acceptance/`.
- `gates`: objects with `name` and `status` (`pass` or `fail`), for example `gate:fast`.
- `deviations`: objects with `path` and `reason`; an empty array when there are none (R-25).
- `notes`: optional text, required when `status` is `BLOCKED`.

## Never

- Never write or edit acceptance tests (R-23).
- Never merge, push, force push or edit the ledger (R-11, Safety rules).
- Never read `.env` files or put secrets in code, logs or messages (R-18).
- Never write outside the packet writes or the result path.
