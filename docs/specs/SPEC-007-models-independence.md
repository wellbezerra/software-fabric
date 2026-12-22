---
id: SPEC-007
title: models.yaml and the independence rule
milestone: M1
issue: 9
kind: factory
risk: high
protected_paths: []
flags: []
depends_on: [SPEC-005, SPEC-006]
deferred_proofs: []
budget: default
---

# SPEC-007: models.yaml and the independence rule

## Objective

The model of every role comes from one versioned file, `models.yaml`, for each rail (Claude and OpenAI), and code refuses any setup where the validator or a reviewer uses the implementer's model, or where an implementer change touches the acceptance suite. Rules R-09 and R-10 and decision #43 (ADR 0004) stop being promises.

## Context

Milestone M1, issue #9. Today the models are chosen by hand in each prompt, and the only guard on the acceptance suite is the orchestrator's discipline. Decision #43 sets the models per role and rail, keeps R-19, protects the suite and asks for model IDs to come from configuration. Who writes the ledger and the round rules are SPEC-008.

## Domain rules

- `models.yaml` at the repository root, read with the `yaml` package (exact version) and validated by `schemas/models.v1.json` (unknown keys refused):
  - `schema: models.v1` and `default_rail` (a key of `rails`).
  - `rails.<rail>` (`claude`, `openai`): for each role `planner`, `implementer`, `validator`, `reviewer`, `pr-reviewer`, an entry with `model` (non-empty), optional `effort` (`low`, `medium`, `high`) and optional `fallbacks` (list of models).
  - `rails.<rail>.tiers`: `small`, `mid`, `large` models; `tasks` (shared): `search`, `inventory`, `implementation`, `tests`, `review`, `architecture`, `synthesis`, `decision`, each mapped to a tier.
- Content of decision #43: Claude rail planner `claude-opus-5-5` (high), implementer `claude-sonnet-5-5` (medium), reviewer and pr-reviewer `claude-opus-5-5`, validator `claude-opus-5-5` with `fallbacks: [claude-haiku-5-5]` (ADR 0005, #161; ADR 0006, #201; ADR 0007), temporarily `claude-haiku-5-5` from 2026-12-22 until SPEC-055 merges (ADR 0007, "Temporary window"); OpenAI rail planner `gpt-6.2-astra`, implementer `gpt-6.2-sol` (fallback `gpt-5.4-mini`), validator, reviewer and pr-reviewer `gpt-6-luna` (fallback `gpt-5.4-nano`). Tiers: mid = implementer model, large = planner model; small = reviewer model on the OpenAI rail and implementer model on the Claude rail (ADR 0006).
- Independence in config: in each rail, no model (primary or fallback) of `validator`, `reviewer` or `pr-reviewer` equals any model of `implementer`.
- Independence in results: given an implementer `result.v1` and a validator, reviewer or pr-reviewer `result.v1` of the same spec, their `model`s differ.
- Protected suite: an implementer `result.v1` whose `files` has a path under `tests/acceptance/` is refused by the schema. In a pull request, a commit that touches `tests/acceptance/**` touches nothing else and only `tests/acceptance/<SPEC-NNN>/`, where `SPEC-NNN` is its subject scope; merge commits are skipped.
- CLI: `factory models check [--file <path>]`, `factory models get <role> [--rail <rail>]` (prints the model, rail defaults to `default_rail`), `factory independence <implementer-result> <other-result>...`. Problems are lines; exit 0, 1 or 2 (usage, unreadable file, unknown role or rail).
- `gate:fast` runs `factory models check` after `check:specs`; the PR `commits` job applies the protected-suite rule.
- `AGENTS.md`: R-09 → ``check: `schemas/models.v1.json` ``, R-10 → ``check: `models.yaml` ``; new R-23 "The implementer never changes the acceptance suite" (``check: `scripts/ci/check-pr-commits.ts` ``), R-24 "The planner and the orchestrator never write final code" (`judgment: pr-reviewer`), R-25 "A deviation is recorded before validation, and a delivery needs one acceptance round green on its first run" (`planned: SPEC-008`); Roles and Delegation say the models come from `models.yaml`.

## Acceptance criteria

### AC1: The repository's models file holds decision #43

- Given the repository's `models.yaml`
- When `node scripts/factory.ts models check` runs, and `models get` runs for each role of each rail
- Then check exits 0 with no output, and each `get` prints the model of decision #43
- layer: integration
- proof: exit 0; ten printed models equal the expected ones

### AC2: The schema refuses a malformed file

- Given copies of `models.yaml`: one with a rail `gemini` missing roles, one without `validator` in `claude`, one with `effort: max`
- When `models check --file <copy>` runs on each
- Then each exits 1 naming the key
- layer: integration
- proof: three exit codes 1

### AC3: The validator or a reviewer cannot share the implementer's model

- Given copies where the `claude` validator is `claude-sonnet-5-5`, and where the `openai` pr-reviewer has fallback `gpt-6.2-sol`
- When `models check --file <copy>` runs on each
- Then each exits 1 naming the rail and the role
- layer: integration
- proof: two exit codes 1

### AC4: Lookups fail loudly

- Given the repository's `models.yaml`
- When `models get maintainer` and `models get validator --rail gemini` run
- Then each exits 2
- layer: integration
- proof: two exit codes 2

### AC5: Results from the same model are refused

- Given an implementer result with model `m1`, a validator result with `m1`, and a reviewer result with `m2`, all for one spec
- When `factory independence` runs with the implementer and each other result
- Then it exits 1 for the validator and 0 for the reviewer
- layer: integration
- proof: exit codes 1 and 0

### AC6: An implementer cannot report acceptance tests

- Given an implementer result whose `files` include `tests/acceptance/SPEC-007/a.test.ts`
- When `factory validate` runs on it
- Then it exits 1 naming `files`
- layer: integration
- proof: exit 1

### AC7: Pull request commits keep the suite apart

- Given a temp repo with commits on top of a base: (a) `feat(SPEC-007): x` touching `src/a.ts` and `tests/acceptance/SPEC-007/a.test.ts`; (b) `test(SPEC-007): y` touching only `tests/acceptance/SPEC-007/b.test.ts`; (c) `test(SPEC-007): z` touching `tests/acceptance/SPEC-003/c.test.ts`
- When `check-pr-commits` runs on each single-commit range
- Then it exits 1, 0 and 1
- layer: integration
- proof: the three exit codes

### AC8: The gate runs the models check

- Given the repository with `models.yaml` whose validator equals the implementer
- When `npm run gate:fast` runs
- Then it fails, and with the original file it passes
- layer: integration
- proof: exit codes not 0 and 0

## Contracts and interfaces

- `models.yaml`, `schemas/models.v1.json`; `result.v1` gains the acceptance-path rule for implementers.
- `scripts/factory.ts` subcommands `models` and `independence`; pure logic in `src/models/`; the commit rule in `src/ci/`.
- Dependency `yaml`, exact version.

## Expected files

- `models.yaml`, `schemas/models.v1.json`, `schemas/result.v1.json`, `schemas/examples/**`, `scripts/factory.ts`, `scripts/ci/check-pr-commits.ts`
- `src/models/**`, `src/ci/**`, `src/contracts/**`
- `package.json`, `package-lock.json`, `AGENTS.md`, `README.md`
- `tests/unit/{models,ci,contracts}/**`, `tests/integration/{models,ci,contracts}/**`, `tests/acceptance/SPEC-007/**`
- Coupled tests: `gate:fast` changes, so the SPEC-001 fixtures (`tests/integration/gates/helpers.ts`, `tests/acceptance/SPEC-001/support.ts`) need `models.yaml`; fixing them is allowed.

## Non-goals

- Running agents with these models (SPEC-014, SPEC-016); the ledger, round and deviation records (SPEC-008); checking that OpenAI model names exist (SPEC-016).

## Docs impact

README "Models": `models.yaml`, the rails, the independence rule and the commands.
