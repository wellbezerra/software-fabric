---
id: SPEC-003
title: "Git hooks: pre-commit and commit-msg"
milestone: M0
issue: 4
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-001, SPEC-002]
deferred_proofs: []
budget: default
---

# SPEC-003: Git hooks: pre-commit and commit-msg

## Objective

Every commit, made by a person or by any AI tool, goes through the same local checks before it exists. The checks refuse commits on `main` or `develop`, files above 20 KB, secret files and secret-looking text, lint suppressions, messages outside Conventional Commits, and AI attribution in the message.

## Context

Milestone M0, issue #4. These rules were prose in the previous template: Conventional Commits and no AI attribution (template issue #125), and the `biome-ignore` ban (a non-goal of SPEC-001). The pure commit checks of `maestri-template-ts` (`git-guard-core.ts`: protected branch, `.env` files, size, secret patterns) are ported with their behaviour. The pre-push nonce is not ported: pushes are guarded by the server (rulesets, SPEC-004).

Local hooks can be skipped with `git commit --no-verify`. That is accepted here: SPEC-004 re-runs the same checks in CI over every commit of a pull request. So the checks must be callable without git hooks.

## Domain rules

- `npm ci` (the `prepare` script) points git at `.githooks/` (`core.hooksPath`). Outside a git repository it does nothing and exits 0.
- The hooks need only `git` and `node`: no AI tool, no network, no global config.
- **Branch:** a commit is refused when the current branch is `main` or `develop`. A detached HEAD is allowed.
- **Size:** a staged file above 20480 bytes is refused, except lockfiles (`package-lock.json` at any depth).
- **Secret files:** a staged path whose file name starts with `.env` is refused, except `.env.example`.
- **Secret text:** a staged text file matching a secret pattern is refused. The patterns are the template's set: private key header, GitHub token, GitHub fine-grained token, Anthropic key, AWS access key, hard-coded credential assignment. The message names the file and the pattern kind and never prints the matched text.
- **Suppressions:** a staged `.ts`, `.tsx`, `.js` or `.mjs` file holding `biome-ignore` or `@ts-nocheck` is refused, naming file and line. Other file types (Markdown, for example) may mention them.
- **Message header:** `type(scope)!: subject`, scope and `!` optional. `type` is one of `feat`, `fix`, `docs`, `test`, `chore`, `refactor`, `perf`, `ci`, `build`, `revert`, `style`. The scope matches `[A-Za-z0-9._-]+`, the subject is not empty, and the header has at most 100 characters. Messages git writes itself (`Merge …`, `Revert "…"`, `fixup! …`, `squash! …`) are accepted.
- **AI attribution:** a message is refused when a `Co-authored-by:` trailer (any case) names an AI tool or vendor (Claude, Anthropic, Codex, OpenAI, Copilot, GPT, Gemini, Cursor), or when any line says "Generated with" followed by one of them or starts with `🤖`. Human co-authors are accepted.
- Every refusal prints one line per problem and exits 1. Everything else exits 0.

## Acceptance criteria

Each AC's fixture is a temporary git repository with this repository's `.githooks/`, scripts, `src/`, `package.json` and a symlinked `node_modules`, hooks installed by `npm run prepare`, on branch `spec/999-x` unless the AC says otherwise. Commits use plain `git commit`.

### AC1: Installing points git at the hooks, and is harmless outside git

- Given a fixture repository, and separately a temp directory that is not a git repository
- When `npm run prepare` runs in each
- Then `git config core.hooksPath` is `.githooks` in the repository
- And in the other directory it exits 0 and creates no `.git`
- layer: integration
- proof: config value equals `.githooks`; exit 0 and no `.git` entry

### AC2: No commits on main or develop

- Given the fixture on branch `main`, then on `develop`, then on `spec/999-x`, each with one valid staged file
- When `git commit -m "feat: x"` runs
- Then it is refused on `main` and `develop`, naming the branch, and accepted on `spec/999-x`
- layer: integration
- proof: exit not 0 with the branch name for the first two; exit 0 and a new commit for the third

### AC3: The 20 KB limit, with lockfiles exempt

- Given staged files of 20481 bytes, 20480 bytes, and a 30000-byte `package-lock.json`, each committed separately
- When `git commit` runs for each
- Then the first is refused, naming the file and its size, and the other two are accepted
- layer: integration
- proof: exit codes not 0, 0, 0; first output contains the path and `20481`

### AC4: Secret files and secret text are refused without echoing the secret

- Given separately staged `.env`, `config/.env.local`, `.env.example`, and `src/a.ts` holding a GitHub-token-shaped string
- When `git commit` runs for each
- Then `.env`, `config/.env.local` and `src/a.ts` are refused, `.env.example` is accepted
- And the output for `src/a.ts` names `GitHub token` and does not contain the string
- layer: integration
- proof: exit codes; output contains `GitHub token` and not the token text

### AC5: Lint suppressions are refused in code, not in prose

- Given separately staged `src/b.ts` with a `// biome-ignore` line, `src/c.ts` with `// @ts-nocheck`, and `notes.md` mentioning both
- When `git commit` runs for each
- Then `src/b.ts` and `src/c.ts` are refused with `file:line`, and `notes.md` is accepted
- layer: integration
- proof: exit codes not 0, not 0, 0; outputs contain `src/b.ts:1` and `src/c.ts:1`

### AC6: Messages follow Conventional Commits

- Given one valid staged file per attempt
- When commits run with the messages `update stuff`, `feat(SPEC-003): add hooks`, `Merge branch 'develop' into spec/999-x`, and `fix: ` followed by 96 characters
- Then the first and last are refused and the middle two are accepted
- layer: integration
- proof: exit codes not 0, 0, 0, not 0; refusals name the header problem

### AC7: AI attribution is refused, human co-authors are accepted

- Given a valid header and, as the body, one of three trailers: `Co-Authored-By: Claude Opus <noreply@anthropic.com>`, `🤖 Generated with Claude Code`, `Co-authored-by: Jane Doe <jane@example.com>`
- When `git commit` runs for each
- Then the first two are refused and the third is accepted
- layer: integration
- proof: exit codes not 0, not 0, 0

### AC8: The checks run without git hooks, for the CI

- Given a commit message file and a list of files with their contents (no git hook involved)
- When `node scripts/hooks/check-commit.ts --message <file> --files <paths…>` runs on content breaking a message rule and a file rule
- Then it exits 1 and prints both problems, with the same lines the hooks print
- layer: integration
- proof: exit 1; output contains both problem lines, identical to the hook output for the same input

## Contracts and interfaces

- `.githooks/pre-commit` and `.githooks/commit-msg`: POSIX `sh` shims that run `node scripts/hooks/<name>.ts "$@"`.
- `scripts/hooks/check-commit.ts --message <file> --files <path>…`: the same checks without git, for the CI (SPEC-004).
- `src/hooks/` holds the pure checks (staged files, message); the scripts only collect git facts and print.
- `package.json`: a `prepare` script, `node scripts/install-hooks.ts`.

## Expected files

- `.githooks/pre-commit`
- `.githooks/commit-msg`
- `scripts/install-hooks.ts`
- `scripts/hooks/**`
- `src/hooks/**`
- `package.json`
- `AGENTS.md` (only the `Enforcement` of the rules this spec enforces, from `planned: SPEC-003` to `check:`)
- `tests/unit/hooks/**`
- `tests/integration/hooks/**`
- `tests/acceptance/SPEC-003/**`
- `README.md`

## Non-goals

- Running the checks in CI and branch rulesets: SPEC-004.
- A pre-push hook: the server guards pushes.
- Running the gates in a hook: `gate:fast` stays a manual and CI step.
- New secret patterns beyond the template's set.

## Docs impact

The README gets a "Git hooks" section: what each hook refuses, and that CI re-runs the checks.
