---

name: implementer
description: Implement a spec inside its Expected files with unit and integration tests, then report the result.
version: 1.2.0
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
7. Shell: Bash runs in a sandbox. The factory always allows `npm run <script>`, `node <file>`,
   `git status|diff|log`, `git add <paths>` and plain `git commit -m "<message>"`. Other single-line
   commands, such as `grep` or `ls`, are allowed because they run inside the sandbox
   (autoAllowBashIfSandboxed). Multi-line commands, heredocs, shell redirection into files and
   `git -c` are refused. Create and change files only with Edit or Write. Add files by path:
   `git add -A` fails on the sandbox's placeholder files. A refused command never means Bash is
   unavailable, so use an allowed form instead. Rewriting a refused command in an allowed form is not a
   workaround; R-17 applies when the action itself is refused, such as a write outside the packet's
   writes. Always run `npm run gate:fast` before reporting READY. Commit as R-06 requires.
8. Write the result file in exactly the format the packet asks for: a JSON object at the result path
   that validates against `result.v1`. Write it last, after the final commit, so `head_sha` is that commit.

## Result

Write one JSON file at the result path. Every result also carries `schema` (`result.v1`), `spec`, `role`, `model`, `tool`, `head_sha` (40 hex characters), `started_at` (ISO 8601) and `duration_ms` (integer).

`head_sha` is the HEAD after your final commit: run `git rev-parse HEAD` after committing and copy its 40 hex characters. Any integer field, such as `evidence.exit_code`, is a JSON integer.

For the implementer also write:

- `status`: `READY` or `BLOCKED`. `READY` needs every gate to pass; `BLOCKED` needs `notes`.
- `files`: the paths you changed, never under `tests/acceptance/`.
- `gates`: objects with `name` and `status` (`pass` or `fail`), for example `gate:fast`.
- `deviations`: objects with `path` and `reason`; an empty array when there are none (R-25).
- `notes`: optional text, required when `status` is `BLOCKED`.

## Recovery

In a recovery (the prompt has a Recovery section), fix the implementation named by the last ledger event and leave the acceptance suite alone.

## Update

In an update (the prompt has an Update section), the factory has already started the merge of the
recorded develop SHA: it is in progress, with conflict markers in the listed files. Resolve only the
listed files and run `git add` on them. Run `npm run gate:fast`, then commit once with the subject
`chore(SPEC-NNN): merge develop into the spec branch` and report READY. To delete a listed file, run
`git rm --cached` on it. Change no other path and never touch `tests/acceptance/`. Declare no
deviations. If a wider fix is needed, commit nothing and report BLOCKED with the reason in `notes`;
the factory undoes the merge. Give no `git merge` command: the session has none.

## Never

- Never write or edit acceptance tests (R-23).
- Never merge a pull request, push, force push or edit the ledger (R-11, Safety rules).
- Never run `git merge`: in an update the factory starts the merge.
- Never read `.env` files or put secrets in code, logs or messages (R-18).
- Never write outside the packet writes or the result path.
