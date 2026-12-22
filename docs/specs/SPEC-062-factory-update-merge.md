---
id: SPEC-062
title: "Start and undo the merge of an update in the factory"
milestone: M3
issue: 241
kind: factory
risk: high
protected_paths: [AGENTS.md]
flags: []
depends_on: [SPEC-048]
deferred_proofs: []
budget: default
---

# SPEC-062: Start and undo the merge of an update in the factory

## Objective

In an update, `factory run` starts the merge of develop before the implementer session and undoes it when nothing is delivered, so the session only resolves the listed files and commits.

## Context

Issue #241. SPEC-048 tells the update session to run `git merge`, but the Claude Code sandbox prevents it: each file an `Edit` rule names is a mount point and `.claude/` is read-only, so git can replace neither. The first real update (SPEC-058) stopped there and left 27 files that would also stop a rerun.

With the merge started outside it, a real session could edit, `git add` and commit, but not delete a listed file or abort the merge.

## Domain rules

For `factory run implementer` with an update packet (`update` `{develop_sha, files}`), on both rails. D is `develop_sha`; HEAD and paths are the spec checkout's.

- Return to base: HEAD, index and tracked files go back to the packet `base_sha`; untracked files that git does not ignore are deleted; the ledger and checkpoint files keep their bytes.
- Start: right before the session, the factory returns the checkout to base and merges D with no commit and no hooks. The session starts with HEAD at `base_sha`, `MERGE_HEAD` at D, exactly the `update` files unmerged, with conflict markers, and every other path of git's automatic merge staged.
- When that merge cannot start, or its unmerged paths are not exactly the `update` files, the factory returns to base and refuses with `cannot start the update merge of <D>: <reason>`: exit 1, no session, no ledger event.
- Task: resolve only the listed files, `git add` them, run gate:fast, commit once with the subject `chore(SPEC-NNN): merge develop into the spec branch`, report READY. To delete a listed file, `git rm --cached`. For a wider fix, commit nothing and report BLOCKED. The prompt and the implementer skill say so and give no `git merge` command, and the Claude settings no longer allow one.
- AGENTS.md Roles, the update sentence becomes: "In an update packet the factory starts the merge of the recorded `develop` SHA; the implementer resolves the conflicts and commits it."
- End: after the session, before it checks what changed, the factory returns to base if HEAD is still at `base_sha`, so a BLOCKED session has nothing to undo. If HEAD moved, it deletes from disk each listed file that HEAD no longer has. Drive does the same before it submits a saved result.
- A READY delivery also needs a commit subject that starts with `chore(SPEC-NNN): merge develop`; otherwise `run` and `submit` refuse with `update delivery commit subject must start with "chore(SPEC-NNN): merge develop"`. Any commit is now a merge, so the subject shows the intent, and the `fix(...)` commit of the SPEC-048 suite stays refused.
- A run that leaves no result to submit (none, quarantined, or budget exhausted) returns to base.
- `next` reissues a stored update packet whatever the checkout holds.
- All else is as in SPEC-048, and other sessions do not change.

## Acceptance criteria

### AC1: The session starts inside the merge

- Given a recorded update and a checkout that (a) is clean, or (b) holds a changed listed file, an altered copy of a file only develop has, and an untracked file
- When drive launches the update session
- Then at launch HEAD is `base_sha`, `MERGE_HEAD` is D, only the `update` files are unmerged, the file only develop has is staged and on disk as in D, and the untracked file of (b) is gone
- layer: integration
- proof: git state and files read inside the session

### AC2: Edit, add and commit deliver the update

- Given AC1 (a)
- When its session only writes the listed files, runs `git add` on them and commits with the subject of the prompt
- Then drive runs implementer, publish, pr-reviewer and merge, and merges a commit with parents `base_sha` then D
- layer: integration
- proof: steps, parents and ledger

### AC3: Nothing asks or allows the session to merge

- Given the launch of AC2
- When its prompt and settings file are read
- Then the prompt has D, the listed files, `git add`, `gate:fast` and `chore(SPEC-NNN): merge develop into the spec branch`, not `git merge --no-ff`; no `permissions.allow` entry has `git merge`
- layer: integration
- proof: prompt text and settings JSON

### AC4: The factory undoes the merge of a BLOCKED session

- Given an update session that changes a listed file, commits nothing and reports BLOCKED
- When drive runs it
- Then the ledger goes from `implementing` to `blocked` with the `update` and `sha` `base_sha`, drive exits 1, and the checkout is clean at `base_sha` with no merge in progress
- layer: integration
- proof: ledger event and git state

### AC5: A failed update session can be rerun

- Given update sessions that (a) crash with a listed file half resolved and an untracked file, (b) crash after the commit, or (c) report READY without a commit
- When drive runs each, and then again with the session of AC2
- Then the first run exits 1, changes no ledger and leaves the checkout as in AC4; the second reaches `reviewing`
- layer: integration
- proof: exit codes, ledgers, git state and steps

### AC6: A wrong delivery is still refused

- Given update sessions that report READY after (a) `git merge --quit` and a commit, which is then no merge, (b) a merge commit with the subject `fix(SPEC-NNN): resolve conflict`, (c) a merge commit that also adds a path outside the `update` files, or (d) the commit of AC2 and then an uncommitted change
- When drive runs each
- Then it exits 1 with a message that has `update delivery`, runs no gate, changes no ledger and leaves the checkout as in AC4
- layer: integration
- proof: stderr, gate logs, ledgers and git state

### AC7: A listed file can be deleted

- Given an update session that runs `git rm --cached` on the listed file, commits, leaves the file on disk and reports READY
- When drive runs it
- Then the spec reaches `reviewing`, HEAD does not have the file, and the checkout is clean without it
- layer: integration
- proof: step, tree of HEAD and git state

## Contracts and interfaces

- Test harness: `tests/acceptance/SPEC-048/support.ts` and the files it re-exports. R-19 allows the validator to read and import them: they are acceptance code, not the implementation. They cover every criterion; none is deferred. A case has 10 s, so set up in `beforeAll` with a longer timeout.
  - Recorded update: `const ctx = await reviewingFixture()`, `const develop = await conflictingDevelop(ctx.fx)`, `await ctx.tracker.setDevelop(develop)`, `await recordUpdate(ctx)`. D is `develop`, the checkout `ctx.wt`, the listed file `CONFLICT_FILE`, the file only develop has `DEVELOP_ONLY`.
  - `sessions(ctx.fx, { update: async (wt, packet) => readyBody(packet.update?.files ?? []) })` gives `calls` and a `launcher` that runs that function in `wt` as the update session. It returns `readyBody(files)` or `blockedBody`; if it throws, the session crashed with no result. `calls[0]?.text` has the prompt.
  - `drive(ctx.fx, [SPEC], { launcher, transport: ctx.tracker.transport, maxSteps: 1 })` stops after the update session and always exits 1.
  - Clean checkout: `statusOutsideCheckpoints(ctx.wt)` is `''`. Ledgers and gate logs: `bothLedgers(ctx)`, `gateLogs(ctx)`.
  - Settings file: `.factory/runs/SPEC-018/<tip>-*.settings.json` in `ctx.wt`; `packet.result_path` ends with `<tip>.json`.

## Expected files

- `AGENTS.md`, `skills/implementer/SKILL.md`
- `docs/run.md`, `docs/workflow.md`, `docs/drive.md`, `docs/skills.md`
- `src/{run,workflow,drive}/**`
- `tests/unit/{run,workflow,drive,skills}/**`, `tests/integration/{run,workflow,drive,skills}/**`
- `tests/acceptance/SPEC-062/**` (validator only)

## Non-goals

- Other saved results with uncommitted changes (#171), a real sandbox in the tests (#136), and where the skill is read from.

## Docs impact

Each listed doc describes its part of the update.
