---
id: SPEC-018
title: Drive an approved spec to develop from one command
milestone: M3
issue: 22
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-015, SPEC-016, SPEC-017]
deferred_proofs: []
budget: default
---

# SPEC-018: Drive an approved spec to develop from one command

## Objective

`factory drive SPEC-NNN` loops assignment, headless run and submission until the spec is merged into develop or reaches an owner gate or a stop.

## Context

M3, issue #22. The M3 exit criterion is a spec going from draft to develop from one chat, with no per-role terminal and no owner step. SPEC-014 runs sessions in `.factory/worktrees/SPEC-NNN`, but `next` and `submit` read HEAD and the ledger in the checkout where they run. This spec makes the worktree the spec checkout for the whole loop.

## Domain rules

- Drive requires an armed factory. A spec in `draft` stops with exit 0 and the state `awaiting_owner_approval`. Drive never approves, raises a budget or merges into main.
- The spec checkout is `.factory/worktrees/SPEC-NNN` on branch `spec/NNN-<slug>`, where the slug comes from the spec file name. On first use, drive creates it from the approved base and copies the verified ledger into it. After that, the worktree ledger is authoritative. Drive refuses when the main checkout ledger is not a prefix of the worktree ledger. The main checkout is never modified.
- Every `next`, `run`, `submit`, `publish`, `merge` and `sync` step uses the spec checkout as the factory root. When the root is the spec worktree, `factory run` uses the root itself as the session directory.
- Drive picks the step from the ledger state:
  - `approved` and `implementing`: implementer.
  - `validating`: validator.
  - `reviewing`: publish, then pr-reviewer.
  - `awaiting_merge`: merge.
  - `merged`: stop with exit 0.
- The rail of each role comes from `--rail <role>=<rail>` options, or else from the models.yaml default. The tool follows the rail: `claude` uses Claude Code and `openai` uses Codex. The SPEC-007 independence checks apply unchanged.
- `blocked`, with any failure including budget, stops with exit 1 and names the failure. A test-bug or implementation-bug block resumes only after its recovery action.
- Drive stops with exit 1 as not converging before a third validation round, or after 20 steps in one invocation.
- A rerun continues from the ledger state. When a valid result already exists for the current tip and assignment, drive submits it without starting a new session. No step appends a ledger event twice.
- Each step prints one JSON line to stdout. The line holds step, role, tool, state before, state after and exit code. Diagnostics go to stderr.
- Exit 0 at merged or at the owner gate, 1 on any stop or refusal, and 2 on invalid usage.

## Acceptance criteria

### AC1: Owner gate

- Given a spec in draft
- When factory drive runs
- Then it exits 0 reporting awaiting_owner_approval, starts no session and writes nothing
- layer: integration
- proof: assert stdout, launcher calls and repository state

### AC2: Spec checkout

- Given an approved spec without a worktree, then one with a diverged main ledger
- When factory drive starts
- Then it creates the worktree on spec/NNN-slug with the verified ledger copied, refuses the divergent ledger, and leaves the main checkout unchanged
- layer: integration
- proof: assert git state, ledger bytes and command outcome in an isolated repository

### AC3: Full loop

- Given fake launchers that return READY, VALIDATED and APPROVED results and a fake GitHub transport
- When factory drive runs once
- Then the spec reaches merged through implementer, validator, publish, pr-reviewer and merge steps in that order, with one JSON line per step, and exits 0
- layer: integration
- proof: assert step lines, ledger events, launcher and transport calls

### AC4: Rails and tools

- Given rail options and models.yaml defaults
- When drive assigns each role
- Then each session uses the tool of its rail, and a validator or pr-reviewer with the implementer's model refuses
- layer: integration
- proof: assert captured launcher commands and command outcome

### AC5: Stops

- Given a blocked implementation, a test-bug block or a budget block
- When factory drive runs
- Then it exits 1 naming the failure, and no further session starts
- layer: integration
- proof: assert stderr, launcher calls and ledger bytes

### AC6: Convergence limits

- Given repeated validation failures or an endless sequence of steps
- When the third validation round or the 21st step would start
- Then drive exits 1 as not converging without starting it
- layer: integration
- proof: assert step lines, launcher calls and exit code

### AC7: Resume

- Given an interrupted drive with a valid result already saved for the current tip
- When factory drive runs again
- Then it submits that result without a new session, continues the loop, and the ledger has no duplicated events
- layer: integration
- proof: assert launcher calls and ledger events

### AC8: Usage

- Given a malformed spec id, a malformed --rail option or an unknown role in it
- When factory drive runs
- Then it exits 2 and names the problem
- layer: integration
- proof: assert exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts drive SPEC-NNN [--rail <role>=<rail>]...`. Launchers and the GitHub transport are injectable for offline tests.
- AGENTS.md R-13 changes to `planned: SPEC-025`, because enabling Project sync needs the App installation in the adopted repository.

## Expected files

- `scripts/factory.ts`, `src/drive/**`, `src/run/**`, `src/workflow/**`, `AGENTS.md`, `README.md`, `docs/**/*.md`
- `tests/unit/drive/**`, `tests/integration/drive/**`, `tests/integration/run/**`, `tests/acceptance/SPEC-018/**` (validator only)

## Non-goals

- Running several specs in parallel, chat integrations, and automatic recovery from blocks.
- Owner approval, budget raises and releases.

## Docs impact

Document the drive command, the spec checkout, step lines, stops and resume.
