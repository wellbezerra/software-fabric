---
id: SPEC-002
title: AGENTS.md is the single rules source
milestone: M0
issue: 3
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-001]
deferred_proofs: []
budget: default
---

# SPEC-002: AGENTS.md is the single rules source

## Objective

Every AI tool (Claude Code, Codex, any other) reads the factory's rules from one file, `AGENTS.md`. Each rule says how it is enforced: by a named check, by a planned spec, or by judgment. `npm run check:docs` refuses any drift: a tool adapter that adds its own rule, a rule without enforcement, a check that does not exist, or an ADR without its required parts.

## Context

Milestone M0, issue #3. In the previous template, the same rule lived in up to seven places (role prompts, `CLAUDE.md`, `AGENTS.md`), and about twenty rules existed only in prose. Principle 1 of the plan needs a machine-readable list of rules first: each rule declares its enforcement, so the prose-only ones become visible. The owner decisions of 2026-12-18 that bind agents in any tool also land here.

## Domain rules

- `AGENTS.md` is the only file that holds rules. A tool adapter (`CLAUDE.md`, and any `GEMINI.md` added later) may hold only: import lines (`@AGENTS.md`), Markdown headings, HTML comments and blank lines.
- `AGENTS.md` has these level-2 sections, in this order: `Project`, `Rules`, `Definition of Done`, `Roles`, `Delegation and subagents`, `Safety`, `Memory and resume`, `Tracking`, `Commits and pull requests`.
- The `Rules` section is one Markdown table with the columns `ID | Rule | Enforcement`.
  - `ID` is `R-NN` (two or more digits), unique, in increasing order.
  - `Enforcement` is exactly one of three forms:
    - ``check: `<repo path>` `` — the path must exist in the repository;
    - `planned: SPEC-NNN` — a spec of the plan that will turn the rule into a check;
    - `judgment: <role>` — a role among `planner`, `implementer`, `validator`, `reviewer`, `pr-reviewer`, `owner`.
- An ADR is `docs/adr/NNNN-<slug>.md`. Its front matter has `status` (`proposed`, `accepted`, `superseded`), `date` (`YYYY-MM-DD`) and `supersedes` (a list, possibly empty). Its body has the level-2 sections `Context`, `Decision` and `Consequences`. Numbers are unique and continuous from `0001`.
- `npm run check:docs` prints one line per problem, as `<file>:<line>: <problem>`, and exits 1 when there is any problem; otherwise it prints nothing and exits 0.
- `gate:fast` runs `check:docs` after `lint`.

## Acceptance criteria

Each AC's fixture is a temp directory with a valid `AGENTS.md`, `CLAUDE.md` and `docs/adr/0001-*.md`; the AC changes one thing and runs `npm run check:docs` there unless it says otherwise.

### AC1: An adapter that adds a rule is refused

- Given a `CLAUDE.md` with `@AGENTS.md` and the line `Always run the tests twice.`
- When `check:docs` runs
- Then it exits 1
- And it prints `CLAUDE.md:<line of that text>:` with a message that adapters hold no rules
- layer: integration
- proof: exit 1; output line starts with `CLAUDE.md:` and the line number of the added text

### AC2: An adapter with only imports, headings and comments passes

- Given a `CLAUDE.md` with a heading, an HTML comment, a blank line and `@AGENTS.md`
- When `check:docs` runs
- Then it exits 0 and prints nothing
- layer: integration
- proof: exit 0, empty stdout and stderr

### AC3: A rule without valid enforcement is refused

- Given an `AGENTS.md` whose rules table has one row with an empty `Enforcement`, and another row with `maybe: later`
- When `check:docs` runs
- Then it exits 1 and names both rows by file and line
- layer: integration
- proof: exit 1; two output lines, each `AGENTS.md:<line>:` of the right row

### AC4: Rule IDs are unique and ordered

- Given an `AGENTS.md` whose rules table has `R-01`, `R-03`, `R-02` and a second `R-03`
- When `check:docs` runs
- Then it exits 1, reporting the out-of-order ID and the duplicate ID
- layer: integration
- proof: exit 1; output names `R-02` as out of order and `R-03` as duplicate

### AC5: A check that does not exist is refused

- Given a rule with ``check: `scripts/does-not-exist.ts` ``
- When `check:docs` runs
- Then it exits 1 and names that path
- And, with the path changed to an existing file, it exits 0
- layer: integration
- proof: first run exit 1 with the path in the output; second run exit 0

### AC6: Missing or misordered sections of AGENTS.md are refused

- Given an `AGENTS.md` without `Tracking` and with `Safety` before `Roles`
- When `check:docs` runs
- Then it exits 1, naming the missing section and the misplaced one
- layer: integration
- proof: exit 1; output contains `Tracking` and `Safety`

### AC7: ADRs need their parts and continuous numbers

- Given three ADRs: `0001` valid, `0003` valid, and `0002` without `Consequences` and with `status: done`
- When `check:docs` runs
- Then it exits 1, reporting the missing section, the invalid status of `0002`, and nothing about `0001` or `0003`
- And, given ADRs `0001` and `0003` only, it reports the gap at `0002`
- layer: integration
- proof: first run exit 1 with output lines only for `0002`; second run exit 1 naming `0002` as missing

### AC8: The repository itself passes, and gate:fast enforces it

- Given the repository at this spec's commit
- When `npm run check:docs` runs, and then `npm run gate:fast` runs
- Then both exit 0
- And, given a fixture copy of the repository whose `CLAUDE.md` gains a rule line, `npm run gate:fast` exits non-zero
- layer: integration
- proof: repository runs exit 0; fixture gate:fast exit not 0 with `CLAUDE.md:` in the output

## Contracts and interfaces

- `npm run check:docs` → `node scripts/check-docs.ts`; exit 0 clean, 1 with problems, 2 on a usage or read error (a missing `AGENTS.md` is a problem, exit 1).
- `src/docs/` holds the pure rules (adapters, `AGENTS.md` sections and table, ADRs), without file system access; the script only reads files.
- `gate:fast` becomes `lint` → `check:docs` → `typecheck` → `test:unit`.

`AGENTS.md` content at this spec's commit, at minimum:

- **Rules:** the current rules; SPEC-001 ones as `check: biome.json` or `check: vitest.config.ts`, the rest `planned:` (commits and file size → SPEC-003, CI and protection → SPEC-004, model independence → SPEC-007, ledger → SPEC-008, coverage → SPEC-022) or `judgment:`.
- **Definition of Done:** the eight items of the plan.
- **Roles:** the roles of the plan, with what each one may write.
- **Delegation and subagents:** when to delegate, minimal context, structured result; model per task (search → smallest, implementation/tests/review → mid, architecture/decisions → largest) until `models.yaml` (SPEC-007).
- **Safety:** no `.env*` reads, no secrets in code or logs, no force push, no writes outside the repository and the temp dir.
- **Memory and resume:** plans, audits and decisions go to the owner's vault (`1-Projects/<project>/`), never to Claude artifacts or Docs; resume from spec, issue and PR until checkpoints (SPEC-019).
- **Tracking:** every spec, task, epic and decision is an issue in Project #6 (Workspace `software-factory`); Status follows every state change.
- **Commits and pull requests:** Conventional Commits in English, owner's name, no AI attribution; `spec/NNN-slug` into `develop`; releases `develop` → `main` reviewed by the owner.

## Expected files

- `AGENTS.md`
- `CLAUDE.md`
- `docs/adr/0001-governance-in-code.md`
- `docs/adr/0002-develop-main-and-batch-releases.md`
- `docs/adr/0003-factory-cli-separate-from-product.md`
- `src/docs/**`
- `scripts/check-docs.ts`
- `package.json`
- `tsconfig.json` (only to include `scripts`)
- `tests/unit/docs/**`
- `tests/integration/check-docs/**`
- `tests/acceptance/SPEC-002/**`
- `README.md`

## Non-goals

- Turning `planned:` rules into checks (each belongs to its spec); `models.yaml`; role skills.
- Judging a rule's meaning: only structure and enforcement are checked.
- `GEMINI.md` or Codex files: Codex reads `AGENTS.md` directly.

## Docs impact

The README points to `AGENTS.md` and `docs/adr/`. ADR 0001 records the plan's principles and cites `maestri-template-ts` ADRs 0003 and 0005 as the model it replaces.
