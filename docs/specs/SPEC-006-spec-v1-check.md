---
id: SPEC-006
title: spec.v1 format and factory check
milestone: M1
issue: 8
kind: factory
risk: medium
protected_paths: []
flags: []
depends_on: [SPEC-005]
deferred_proofs: []
budget: default
---

# SPEC-006: spec.v1 format and factory check

## Objective

Every spec is checked by code before the owner reads it: `factory check` refuses a spec whose front matter breaks `spec.v1` or whose body breaks the format, and the gate runs it on every spec in the repository. Rule R-08 (one objective, at most 8 acceptance criteria, at most 8 KB, valid front matter) stops being a promise and becomes a check.

## Context

Milestone M1, issue #8. SPEC-001 to SPEC-005 were written by hand in one format, checked only by reading. The previous template had a body checker (`spec-core.ts`) but no front matter; this spec ports its body rules to the format used here and adds a JSON Schema for the front matter, validated with the SPEC-005 contracts code.

## Domain rules

- Spec files are `docs/specs/SPEC-NNN-<slug>.md` (`<slug>` is lowercase letters, digits and dashes). `docs/specs/TEMPLATE.md` is the starting point and is not a spec.
- Front matter: the file starts with a `---` line and the front matter ends at the next `---` line. It is a YAML subset: `key: value` lines, where a value is a bare or double-quoted string, an integer, an inline list `[a, b]` (possibly empty) or, with nothing after the colon, a block list of `- item` lines. Anything else is a problem naming the line.
- `schemas/spec.v1.json` (JSON Schema 2020-12, unknown keys refused): `id` (`^SPEC-\d{3}$`), `title` (non-empty), `milestone` (`^M\d+$`), `issue` (positive integer), `kind` (`factory` or `product`), `risk` (`low`, `medium` or `high`), `protected_paths` and `flags` (lists of strings), `depends_on` (list of spec ids), `deferred_proofs` (list of strings matching `^AC\d+ — \S.* — \S.*$`), `budget` (`default` or a positive number). All are required.
- Body rules:
  - `id` equals the `SPEC-NNN` of the file name; the first heading is `# <id>: <title>` with the front matter's title.
  - Level-2 sections, each once, non-empty, in this order: `Objective`, `Context`, `Domain rules`, `Acceptance criteria`, `Contracts and interfaces`, `Expected files`, `Non-goals`, `Docs impact`.
  - `Objective` is one paragraph.
  - `Acceptance criteria` holds 1 to 8 level-3 headings `ACn: <title>`, numbered from 1 without gaps. Each has, in order: `- Given`, `- When`, `- Then`, any number of `- And`, `- layer: <unit|integration|e2e>` and `- proof: <text>`, each with text.
  - Every `deferred_proofs` entry names an existing criterion.
  - No `{{` anywhere; the file is at most 8192 bytes.
- `factory check [<file>...]`: with no file, checks every `docs/specs/SPEC-*.md`; none found is clean. Each problem is one line `<file>[:<line>] <message>`. Exit 0, 1 (problems) or 2 (usage, or a named file that cannot be read).
- `npm run check:specs` runs `factory check`, and `gate:fast` runs it after `check:docs`.
- `AGENTS.md`: R-08 → ``check: `schemas/spec.v1.json` ``.

## Acceptance criteria

### AC1: The repository's specs pass

- Given `docs/specs/` with SPEC-001 to SPEC-006
- When `node scripts/factory.ts check` runs
- Then it exits 0 and prints nothing
- layer: integration
- proof: exit 0, empty output

### AC2: Front matter is checked by the schema

- Given copies of a valid spec: one with `risk: extreme`, one without `issue`, one with an extra key `owner: me`
- When `factory check` runs on the three
- Then it exits 1 with at least one line per file naming the key
- layer: integration
- proof: exit 1; lines naming `risk`, `issue` and `owner`

### AC3: Front matter outside the YAML subset is refused

- Given a spec whose front matter has a nested map (`budget:` followed by `  usd: 5`), and a spec with no closing `---`
- When `factory check` runs on each
- Then each exits 1 naming the file
- layer: integration
- proof: two exit codes 1

### AC4: The id, the file name and the title agree

- Given a valid spec saved as `SPEC-007-x.md` while its `id` is `SPEC-006`, and one whose heading title differs from `title`
- When `factory check` runs on each
- Then each exits 1
- layer: integration
- proof: two exit codes 1, naming `id` and `title`

### AC5: Sections are complete and in order

- Given specs with: `Non-goals` missing; `Context` before `Objective`; an empty `Docs impact`; an `Objective` of two paragraphs
- When `factory check` runs on each
- Then each exits 1 naming the section
- layer: integration
- proof: four exit codes 1

### AC6: Acceptance criteria follow the scenario format

- Given specs with: 9 criteria; criteria numbered AC1, AC3; an AC without `- Then`; an AC with `- layer: manual`; a `deferred_proofs` entry for `AC9` in a spec with 8 criteria
- When `factory check` runs on each
- Then each exits 1
- layer: integration
- proof: five exit codes 1, each naming the criterion

### AC7: Size and placeholders

- Given a valid spec padded to 8193 bytes, and `docs/specs/TEMPLATE.md` passed by name
- When `factory check` runs on each
- Then each exits 1, the first naming the size and the second the placeholder
- layer: integration
- proof: two exit codes 1

### AC8: The gate runs it

- Given the repository with an invalid spec added to `docs/specs/`
- When `npm run gate:fast` runs
- Then it fails, and with the spec removed it passes
- layer: integration
- proof: exit codes not 0 and 0

## Contracts and interfaces

- `schemas/spec.v1.json`; `scripts/factory.ts` gains `check`; npm script `check:specs`.
- Pure logic in `src/specs/`: front matter parser, body checks; schema validation reuses `src/contracts/`.
- `docs/specs/TEMPLATE.md`: every section with `{{...}}` placeholders and short guidance.

## Expected files

- `schemas/spec.v1.json`, `scripts/factory.ts`, `src/specs/**`, `src/contracts/**` (reuse only)
- `docs/specs/TEMPLATE.md`, `package.json` (scripts only), `AGENTS.md` (R-08 only), `README.md`
- `tests/unit/specs/**`, `tests/integration/specs/**`, `tests/acceptance/SPEC-006/**`
- Coupled tests: `gate:fast` changes, so the SPEC-001 fixtures (`tests/integration/gates/helpers.ts`, `tests/acceptance/SPEC-001/support.ts`) run `check:specs` with no `docs/specs/` (clean by rule); fixing them is allowed if they break.

## Non-goals

- `models.yaml` (SPEC-007); `factory new` creating a spec from the template (SPEC-009); the owner's approval token (SPEC-010); checking the quality of what a spec says.

## Docs impact

README "Specs": the format, the template, and `factory check`.
