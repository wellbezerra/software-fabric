---
id: SPEC-001
title: Repository skeleton with strict gates
milestone: M0
issue: 2
kind: factory
risk: low
protected_paths: []
flags: []
depends_on: []
deferred_proofs: []
budget: default
---

# SPEC-001: Repository skeleton with strict gates

## Objective

Anyone (a person or an agent, with any AI tool) runs `npm ci` and then `npm run gate:fast` or `npm run gate:full` on a fresh clone and gets one verdict. The gate fails on any lint, format, type or test failure, and also on a focused test, a skipped test or a `@ts-ignore`.

## Context

First spec of the factory (milestone M0, issue #2). Every later spec relies on these two gates as the official verdict, so they must be strict from the start: in the previous template, `.only`, `.skip` and `@ts-ignore` were only forbidden in prose (template issue #123).

The configuration reuses what the `maestri-template-ts` proved (`cf9083a`: `tsconfig.json`, `biome.json`, tool versions). It drops what existed there only to patch the CI and the suite: shards, the machine-wide lock and the slow-test report. This spec is built in the bootstrap mode of the plan (section 10): no factory CLI and no ledger yet.

## Domain rules

- Node 24 or later. `.nvmrc` says `24`, `engines.node` says `>=24`, and `.npmrc` sets `engine-strict=true`, so `npm ci` refuses an older Node.
- ESM only (`"type": "module"`). TypeScript files run directly on Node (type stripping): no build step, and `tsc` only type-checks (`noEmit`).
- TypeScript is strict: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
- Biome is both linter and formatter. Every diagnostic is an error: `biome check` with `--error-on-warnings`. These rules are errors: `noFocusedTests`, `noSkippedTests`, `noTsIgnore`.
- Three test layers, each in its own folder: `tests/unit`, `tests/integration` and `tests/acceptance/SPEC-NNN`.
- Test time limits: 1 s per case in `unit`, 10 s per case in `integration` and `acceptance`. A case over its limit fails.
- `gate:fast` = lint and format check + type check + unit tests. `gate:full` = `gate:fast` + integration tests + acceptance tests. Both stop at the first failing step and exit non-zero.
- No gate command can pass by construction: no `|| true`, no `--passWithNoTests`, no test filter.
- Tests never read `.env` files (Vitest `envDir: false`).
- Exact dependency versions, a committed `package-lock.json`, and only four dev dependencies: `@biomejs/biome`, `typescript`, `vitest`, `@types/node`.

## Acceptance criteria

The fixture in every AC is a temporary copy of the repository's config files (`package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`) using the repository's installed `node_modules`. Each AC adds the one file named in it.

### AC1: A lint error fails gate:fast

- Given a fixture with a source file in `src/` that declares a variable it never uses
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero
- And the output names that file
- layer: integration
- proof: exit code is not 0 and stdout+stderr contain the file path

### AC2: A format deviation fails gate:fast

- Given a fixture with a valid source file that uses double quotes and 4-space indentation
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero and names that file
- layer: integration
- proof: exit code is not 0 and the output contains the file path

### AC3: A strict type error fails gate:fast

- Given a fixture with a source file that returns `array[0]` from a function typed to return `number` (unchecked index access)
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero
- And the output shows a TypeScript error for that file
- layer: integration
- proof: exit code is not 0 and the output contains the file path and `error TS`

### AC4: A focused test fails gate:fast

- Given a fixture with a passing unit test written as `it.only(...)` (and, in a second case, `describe.only(...)`)
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero
- And the output names the focused-test rule
- layer: integration
- proof: both cases exit non-zero and the output contains `noFocusedTests`

### AC5: A skipped test fails gate:fast

- Given a fixture with a unit test written as `it.skip(...)` (and, in a second case, `describe.skip(...)`)
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero
- And the output names the skipped-test rule
- layer: integration
- proof: both cases exit non-zero and the output contains `noSkippedTests`

### AC6: A ts-ignore comment fails gate:fast

- Given a fixture with a source file that holds a `// @ts-ignore` comment above a valid line
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero
- And the output names the ts-ignore rule
- layer: integration
- proof: exit code is not 0 and the output contains `noTsIgnore`

### AC7: The layers are separated and gate:full covers all three

- Given a fixture whose unit tests pass and that has one failing test, either in `tests/integration` or in `tests/acceptance/SPEC-999`
- When `npm run gate:fast` runs, and then `npm run gate:full` runs
- Then `gate:fast` exits 0
- And `gate:full` exits non-zero and names the failing test file
- layer: integration
- proof: for each of the two layers, gate:fast exit 0 and gate:full exit not 0 with the file path in the output

### AC8: A slow unit test fails, and the clean repository passes

- Given a fixture with one unit test that waits 1.5 s and then passes
- When `npm run gate:fast` runs in the fixture
- Then it exits non-zero and reports a timeout for that test
- And, given the repository itself at this spec's commit, `npm run gate:fast` exits 0
- layer: integration
- proof: fixture exit not 0 with the test name and `timed out` in the output; repository exit 0

## Contracts and interfaces

npm scripts (all exit non-zero on failure):

| Script | Runs |
| --- | --- |
| `lint` | `biome check --error-on-warnings .` |
| `format` | `biome format --write .` (local helper, not a gate) |
| `typecheck` | `tsc --noEmit` |
| `test:unit` | Vitest, `unit` project |
| `test:integration` | Vitest, `integration` project |
| `test:acceptance` | Vitest, `acceptance` project |
| `gate:fast` | `lint` → `typecheck` → `test:unit` |
| `gate:full` | `gate:fast` → `test:integration` → `test:acceptance` |

The Vitest config defines three projects (`unit`, `integration`, `acceptance`), each with its own folder and test timeout.

## Expected files

- `package.json`
- `package-lock.json`
- `.nvmrc`
- `.npmrc`
- `tsconfig.json`
- `biome.json`
- `vitest.config.ts`
- `src/index.ts`
- `tests/unit/**`
- `tests/integration/gates/**`
- `tests/acceptance/SPEC-001/**`
- `README.md`

## Non-goals

- Git hooks, the 20 KB file limit and a ban on `biome-ignore` comments: SPEC-003.
- CI and branch rulesets: SPEC-004.
- `AGENTS.md`, `CLAUDE.md` and ADRs: SPEC-002.
- Coverage: SPEC-022.
- Any `factory` command, ledger or schema: M1 and M2.

## Docs impact

The README gets a "Gates" section: install with `npm ci` and run the two gates.
