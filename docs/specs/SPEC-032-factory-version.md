---
id: SPEC-032
title: "Print the factory version"
milestone: M3
issue: 87
kind: factory
risk: low
protected_paths: []
flags: []
depends_on: []
deferred_proofs: []
budget: default
---

# SPEC-032: Print the factory version

## Objective

`factory version` prints the package name and version as one JSON line.

## Context

M3, issue #87. It replaces SPEC-031, validated but blocked by a SPEC-017 acceptance case that failed inside drive worktrees (#107). Earlier attempts: SPEC-026 (#91), SPEC-027 (#93), SPEC-028 (#99) and SPEC-030 (#105). This is the first spec delivered end to end by `factory drive` with real headless sessions, which is the M3 exit criterion (#17). The scope is deliberately small so the run proves the loop, not the feature.

## Domain rules

- `node scripts/factory.ts version` reads `name` and `version` from the repository `package.json` and prints exactly one line to stdout: `{"name":"<name>","version":"<version>"}`, followed by a newline.
- It works whether the factory is armed or disarmed, and it writes nothing.
- Any extra argument exits 2 with a stderr line that names the argument, followed by the usage line `usage: factory.ts version`.
- An unreadable `package.json`, or one without a string `name` and `version`, exits 1 with a stderr line naming the problem.
- The top-level usage line of `factory.ts` lists `version`.

## Acceptance criteria

### AC1: Version output and refusals

- Given a repository copy with a valid package.json, then one with an extra argument, then one whose package.json lacks a version
- When factory version runs in each
- Then it prints the name and version JSON line and exits 0, exits 2 naming the extra argument, and exits 1 naming the missing version, writing no files
- layer: integration
- proof: assert stdout, stderr, exit codes and the file list in temporary copies made from the tracked files (`git ls-files`) plus a symlink to the repository `node_modules`, never by copying the whole directory

## Contracts and interfaces

- `node scripts/factory.ts version`.

## Expected files

- `scripts/factory.ts`, `src/version/**`, `README.md`, `docs/*.md`
- `tests/unit/version/**`, `tests/integration/version/**`, `tests/acceptance/SPEC-032/**` (validator only)

## Non-goals

- Changing how versions are bumped or released.
- Printing git, tool or model versions.

## Docs impact

Add the command to the CLI reference in the docs.
