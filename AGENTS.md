# AGENTS.md

The rulebook of the software factory. It is the only file that holds rules; tool adapters such as
`CLAUDE.md` only import it. Codex reads this file directly.

## Project

The factory takes a spec from draft to a merged change. A deterministic `factory` CLI owns the spec
state machine; agents do the work and hand in results, and never write state. The owner gates only
spec approval and production releases.

Branches: `spec/NNN-slug` into `develop` by pull request, then a release pull request from
`develop` into `main`. Rules are checked by code wherever possible; each rule below says how it is
enforced. Decisions are recorded in `docs/adr/`.

## Rules

Enforcement is `check: <path>` (a file that exists), `planned: SPEC-NNN` (a spec that will make it
a check) or `judgment: <role>` (the role that judges it). `npm run check:docs` verifies this table.

| ID   | Rule                                                                                                                | Enforcement                             |
| ---- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| R-01 | Lint and format errors fail the gate                                                                                | check: `biome.json`                     |
| R-02 | No focused or skipped tests and no ts-ignore                                                                        | check: `biome.json`                     |
| R-03 | Test time limits: 1 s per unit case, 10 s per integration or acceptance case                                        | check: `vitest.config.ts`               |
| R-04 | Rules live only in AGENTS.md; tool adapters hold none                                                               | check: `scripts/check-docs.ts`          |
| R-05 | No commits on main or develop; files up to 20 KB; no secret files or secret text; no lint suppressions              | check: `scripts/hooks/pre-commit.ts`    |
| R-06 | Commit messages follow Conventional Commits and carry no AI attribution                                             | check: `scripts/hooks/commit-msg.ts`    |
| R-07 | Changes reach develop only by pull request with green CI; main only by a release pull request reviewed by the owner | check: `scripts/protection.ts`          |
| R-08 | A spec has one objective, at most 8 acceptance criteria, at most 8 KB and valid front matter                        | check: `schemas/spec.v1.json`           |
| R-09 | Validator and PR reviewer use a model different from the implementer                                                | check: `schemas/models.v1.json`         |
| R-10 | Subagents use the simplest model that solves the task                                                               | check: `models.yaml`                    |
| R-11 | Only the factory writes the ledger and checkpoints and consumes owner approval tokens                               | check: `src/ledger/index.ts`            |
| R-12 | The owner approves a spec's scope before implementation                                                             | check: `src/approval/index.ts`          |
| R-13 | Every spec, task, epic and decision is an issue in GitHub Project #6 with its current Status                        | planned: SPEC-025                       |
| R-14 | Every spec stays within its cost ceiling                                                                            | check: `src/budget/index.ts`            |
| R-15 | Coverage never drops                                                                                                | planned: SPEC-022                       |
| R-16 | Implement only what the spec asks; a file outside its Expected files is a deviation                                 | judgment: pr-reviewer                   |
| R-17 | Correct failures autonomously and rerun checks within Safety limits. Never bypass, disable or weaken checks.        | judgment: reviewer                      |
| R-18 | Never read .env files; never put secrets in code, logs or messages                                                  | judgment: reviewer                      |
| R-19 | The validator writes acceptance tests from the spec without reading the implementation                              | judgment: validator                     |
| R-20 | Plans, audits and decisions go to the owner's vault, never to Claude artifacts or Claude Docs                       | judgment: owner                         |
| R-21 | Commits and pull requests are in English and in the owner's name                                                    | judgment: pr-reviewer                   |
| R-22 | Every pull request is linked to the issue it resolves and is an item of GitHub Project #6                           | judgment: pr-reviewer                   |
| R-23 | The implementer never changes the acceptance suite                                                                  | check: `scripts/ci/check-pr-commits.ts` |
| R-24 | The planner and the orchestrator never write final code                                                             | judgment: pr-reviewer                   |
| R-25 | A deviation is recorded before validation, and a delivery needs one acceptance round green on its first run         | check: `src/ledger/state.ts`            |
| R-26 | Every defect found becomes a `bug` issue in Project #6 at once, even when it blocks a release                       | judgment: reviewer                      |
| R-27 | No bug is hidden, downgraded, closed for convenience or deferred without a written record                           | judgment: reviewer                      |
| R-28 | A spec is done only when no open bug is linked to its scope                                                         | planned: SPEC-035                       |
| R-29 | A release needs no open bug, or an exception the owner approved in writing outside the agent                        | planned: SPEC-035                       |
| R-30 | A recurring defect pattern becomes an automated lint or check when feasible; its origin issue stays                 | judgment: reviewer                      |
| R-31 | Every open bug carries one severity label; a change of severity is recorded with its reason                         | judgment: reviewer                      |

Checkpoint enforcement remains pending in SPEC-019. The factory verifies approval tokens through
its local approval command and consumes them through the ledger transition.

## Definition of Done

A spec is done only when all of these hold:

1. `factory check` is green.
2. `gate:full` is green on the final SHA, run by the orchestrator.
3. A model different from the implementer validated the spec.
4. The PR reviewer returned APPROVED.
5. A new flag starts off, and both of its states are tested.
6. Coverage did not drop (from M5).
7. Cost stayed within the spec's ceiling, measured in LangWatch.
8. The factory verified the spec's complete ledger at merge, and the orchestrator merged the PR
   into `develop`. The ledger stays local to the factory and is never part of the PR.
9. No open bug is linked to the spec's scope (R-28).

## Roles

The model of every role comes from `models.yaml`, per rail.

- **Owner**: approves a spec's scope and release pull requests to `main`. Writes plans and
  decisions in the vault. Never needs to review ordinary spec pull requests.
- **Orchestrator** (code, not an agent): runs the state machine, gates, merges and ledger. The only
  writer of the ledger and checkpoints. It consumes tokens signed by the owner.
- **Planner**: writes specs and their Expected files. Never writes product code.
- **Implementer**: writes code, unit and integration tests, and docs inside the spec's Expected
  files. Never writes acceptance tests, never merges a pull request, never edits the ledger. In an
  update packet the factory starts the merge of the recorded `develop` SHA; the implementer resolves
  the conflicts and commits it.
- **Validator**: runs in a blind phase, with a model different from the implementer. Writes
  acceptance tests under `tests/acceptance/SPEC-NNN/` from the spec alone. Never reads the
  implementation and never edits code.
- **Reviewer**: reviews a change against the rules and reports findings. Never edits the change.
- **PR reviewer**: a model different from the implementer. Reviews the final pull request and returns
  APPROVED or findings. Never edits files and never merges.

## Delegation and subagents

- Delegate search, inventory, impact analysis, tests and review to subagents.
- Give a subagent the minimum context it needs, and ask for a structured result, not a transcript.
- Pick the simplest model that solves the task: search and inventory use the smallest model;
  implementation, tests and review use the mid model; architecture, synthesis and decisions use the
  largest. The model of each role and tier
  comes from `models.yaml`; never hard-code one.
- A subagent follows every rule here, including Safety. A subagent never decides scope.

## Project skills

The owner chose these skills from `mattpocock/skills` for work on this project. They live in
`.agents/skills/` and, as equal copies, in `.claude/skills/`, pinned by `skills-lock.json`. Use each
one for its purpose; where a skill and this file disagree, this file wins. Never edit the installed
copies.

- `grilling`: settle an open scope or decision with the owner before writing it down.
- `domain-modeling`: glossary terms and ADRs. An ADR keeps this repository's format, and a replaced
  ADR is marked superseded. No ADR is ever deleted.
- `to-spec`: turn a settled discussion into a spec. The output is a `spec.v1` made with `factory new`
  from `docs/specs/TEMPLATE.md`, not the skill's own template.
- `to-tickets`: split a plan into issues of Project #6, each one spec sized (R-08).
- `triage`: sort incoming issues. Project Status and the severity labels replace the skill's state
  labels, and comments carry no AI disclaimer. Never run code of an external pull request.
- `codebase-design`: vocabulary for module interfaces and seams.
- `tdd`: how the implementer works. The acceptance criteria are the agreed seams.
- `code-review`: review a change since `origin/develop`, against this file and its spec or issue.
- `pr`: the pull request body, with the closing keyword of Tracking.
- `teach`: lessons for the owner, always under the temp directory, never in this checkout.

No skill applies its own state label, such as `ready-for-agent`: Project Status holds the state. When a
skill asks for `/setup-matt-pocock-skills`, use this file instead.

A factory session follows its role skill in `skills/` first, never waits for an answer from the
owner, and never reads what its role must not see because a skill suggests it.

## Safety

- Never read `.env*` files. Never put secrets in code, logs, commits or messages.
- Never force push. Never rewrite published history.
- Write only inside the repository and the temp directory.
- Diagnose failures, correct their root cause within the assigned role and rerun the original
  check. Retry transient failures within budget. Preserve first-run evidence and round limits.
- Never bypass permissions or disable, skip or weaken checks. Stop and report when recovery
  requires owner authorization, exceeds approved scope or budget, or crosses a security boundary.

## Continuous run

- The orchestrating session drives the factory in a loop until the release pull request from
  `develop` to `main` is open: it takes the next open bug in severity order, otherwise the next
  approved spec, delivers it through the factory, updates its Status and continues without asking
  the owner between steps.
- Failures are corrected under Safety and R-17, within the round and budget limits.
- Besides every stop that Safety requires, the loop stops and asks the owner for: a change to the
  rules, checks, ledger, approval signing or branch protection; scope approval of a spec (specs
  are batched so the owner signs them together); a budget raise; `--escalate`; a third validation
  round; or a bug exception for a release.
- Every open bug is fixed, or has an owner exception (R-29), before the release pull request is
  opened. Progress is recorded on the GitHub issues of the work. The owner reviews and merges the
  release pull request.

## Memory and resume

- Plans, audits and decisions go to the owner's vault (`1-Projects/<project>/`), never to Claude
  artifacts or Claude Docs.
- To resume work, read the spec, its issue and its pull request. Checkpoints (SPEC-019) will
  replace this.

## Tracking

- Every spec, task, epic and decision is an issue in Project #6 (Workspace `software-factory`).
- Its Status follows every state change.
- Every pull request is linked to the issue it resolves and is an item of Project #6 with the issue's fields. An implementation PR uses a closing keyword (`Closes #N`); a spec-text PR comes from a branch linked to the issue (`gh issue develop N`), so the issue stays open until the implementation merges.

## Bugs

- Every defect found becomes an issue labeled `bug` at once, in Project #6, even when it blocks a
  release. Finding no open bugs never excuses skipping the issue for a new defect.
- A bug found in a spec's scope is a sub-issue of that spec's issue.
- Every bug gets one severity label when it is opened, and bugs are fixed in that order:
  - `severity:critical`: blocks the flow with no recovery path, or silently corrupts state or
    tracking;
  - `severity:high`: breaks a flow, but a manual workaround exists;
  - `severity:medium`: slows or annoys; a retry or a simple step recovers;
  - `severity:low`: cosmetic, a coverage gap or an edge case with no user impact.
- A change of severity is recorded in a comment on the bug, with its reason.
- Never hide a bug, lower its severity, close it for convenience or defer it without a written
  record, to clear the queue or unblock a delivery.
- When a defect pattern recurs and an automated lint or check is technically feasible, open an
  issue labeled `lint` that promotes it. The origin bug stays recorded and follows its own fix.
- A release is finalized only when no issue labeled `bug` is open, unless the owner approved an
  exception in writing outside the agent, naming each excepted bug. An agent never writes or
  infers that exception.

## Commits and pull requests

- Commits follow Conventional Commits, in English, in the owner's name, with no AI attribution.
- Work happens on `spec/NNN-slug` and goes into `develop` by pull request once CI, the validator
  and the PR reviewer approve.
- Releases go from `develop` to `main` by a release pull request reviewed by the owner. Urgent
  fixes use `hotfix/*`.
