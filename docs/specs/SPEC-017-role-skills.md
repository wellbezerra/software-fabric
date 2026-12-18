---
id: SPEC-017
title: Versioned role skills for every run
milestone: M3
issue: 21
kind: factory
risk: medium
protected_paths: []
flags: []
depends_on: [SPEC-014, SPEC-016]
deferred_proofs: []
budget: default
---

# SPEC-017: Versioned role skills for every run

## Objective

Give each of the five roles a versioned skill that every `factory run` session receives, whatever the tool.

## Context

M3, issue #21. The plan places role procedures in `skills/<role>/SKILL.md` instead of presets or terminal prompts. SPEC-014 and SPEC-016 build the prompt from packet data only. This spec adds the role skill to that prompt. Rules stay in AGENTS.md (R-04), so a skill describes how a role works and cites rule IDs without restating them.

## Domain rules

- The skills are `skills/planner/SKILL.md`, `skills/implementer/SKILL.md`, `skills/validator/SKILL.md`, `skills/reviewer/SKILL.md` and `skills/pr-reviewer/SKILL.md`.
- Each skill starts with YAML front matter holding `name`, `description` and `version`. `name` equals the directory name, `description` is non-empty, and `version` is semver. The body has the sections `## Inputs`, `## Procedure`, `## Result` and `## Never`, in that order. Each skill is at most 8 KB.
- The `## Result` section names every field that `schemas/result.v1.json` requires for the role. A skill contains no AGENTS.md rule table row (a line starting with `| R-`).
- `factory skills check` validates every skill and exits 0 when all are valid and 1 otherwise, with one diagnostic line per problem. A unit test runs the same validation over the repository's skills, so `gate:fast` fails on an invalid skill.
- `factory run` puts the skill body of the packet role, without front matter, in front of the packet data in the prompt for both tools. It never includes another role's skill. A missing or invalid skill for the role refuses before any session.
- The run record gains `skill: {name, version, sha256}`, where sha256 is the hash of the exact skill bytes used. Telemetry gains the attribute `factory.skill_version`: a resource attribute for Claude Code and a span attribute for the Codex export.
- Exit 0 on success, 1 on refusal or invalid skills, 2 on invalid usage. Diagnostics go to stderr.

## Acceptance criteria

### AC1: Repository skills

- Given the repository after this spec
- When factory skills check runs
- Then all five skills exist, pass every rule above and the command exits 0
- layer: integration
- proof: assert command outcome against the repository

### AC2: Skill refusals

- Given skills with a missing file, a name that differs from its directory, a non-semver version, a missing or misordered section, a size over 8 KB, a missing required result field or a rule table row
- When factory skills check runs
- Then it exits 1 with one specific diagnostic per problem
- layer: integration
- proof: assert exit code and stderr for each defect in an isolated copy

### AC3: Gate coverage

- Given an invalid skill in the repository
- When the unit layer runs
- Then the skills unit test fails and names the skill
- layer: unit
- proof: assert the validation function result used by the unit test

### AC4: Prompt composition

- Given packets for each role on both rails
- When factory run builds the session
- Then the prompt holds that role's skill body before the packet data and no other role's skill
- layer: integration
- proof: assert captured launcher arguments for Claude Code and Codex

### AC5: Run record and telemetry

- Given a completed run with telemetry on
- When the run record is written
- Then it holds the skill name, version and sha256 of the bytes used, and the telemetry carries factory.skill_version for both tools
- layer: integration
- proof: assert record contents, captured child environment and captured exported span

### AC6: Missing skill

- Given a role whose skill is missing or invalid
- When factory run starts for that role
- Then it exits 1 naming the skill and no session starts
- layer: integration
- proof: assert captured launcher calls and command outcome

### AC7: Usage

- Given unknown subcommands or extra arguments
- When factory skills runs
- Then it exits 2 and names the problem
- layer: integration
- proof: assert exit codes and stderr

## Contracts and interfaces

- `node scripts/factory.ts skills check [--dir <path>]` validates `skills/` by default.
- The run record gains `skill`. The prompt builder takes the skill body.

## Expected files

- `skills/**`, `scripts/factory.ts`, `src/skills/**`, `src/run/**`, `README.md`, `docs/**/*.md`
- `tests/unit/skills/**`, `tests/integration/skills/**`, `tests/unit/run/**`, `tests/integration/run/**`, `tests/acceptance/SPEC-017/**` (validator only)

## Non-goals

- Installing skills into tool-specific directories such as `.claude/skills`.
- Choosing models, which stays in `models.yaml`.

## Docs impact

Document the skill format, the skills check command and how runs use skills.
