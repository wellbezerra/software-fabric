# Role skills

Each role has a versioned skill in `skills/<role>/SKILL.md`: `planner`, `implementer`, `validator`,
`reviewer` and `pr-reviewer`. A skill says how a role works; it cites rule IDs and never copies the
rules, which live only in `AGENTS.md` (R-04).

## Format

- Front matter with `name` (equal to the directory name), a non-empty `description` and a semver `version`.
- Body sections `## Inputs`, `## Procedure`, `## Result` and `## Never`, in that order.
- `## Result` names every field `schemas/result.v1.json` requires for the role, in backticks.
- At most 8 KB, and no line starting with `| R-`.

## Check

`node scripts/factory.ts skills check [--dir <path>]` validates the five skills (default `skills/`) and
prints one line per problem on stderr. Exit 0 when valid, 1 when not, 2 for invalid usage. The unit test
`tests/unit/skills/skills.test.ts` runs the same validation, so `gate:fast` fails on an invalid skill.

## Update

The implementer skill has an Update section: the factory starts the merge of the recorded develop
SHA, and the skill resolves the listed files, runs `git add` and commits the merge; it runs no `git merge`
and never merges a pull request.

## Use in runs

`factory run` loads the skill of the packet role from `<repo>/skills`, validates it and puts its body,
without front matter, in front of the packet data in the prompt, for Claude Code and Codex alike. No
other role's skill is included. A missing or invalid skill refuses with exit 1 before any session.
The run record holds `skill: {name, version, sha256}` (the hash covers the exact file bytes). With
telemetry on, `factory.skill_version` is a resource attribute for Claude Code and a span attribute for
the Codex export.

Inside the Claude Code sandbox the gates work as is: the vitest scripts use `--configLoader native` so Vite writes no temp file under `node_modules`, and Biome skips the sandbox placeholders (`.mcp.json`, `.claude`, `.vscode`, `.idea`).

## Project skills

Apart from the role skills, `.agents/skills/` holds third-party skills for Codex, and `.claude/skills/`
holds equal copies for Claude Code (copies, not links: some suites copy every tracked file one by one).
`AGENTS.md` says when to use each. `factory skills check` does not cover them, `factory run` does not put
them in a prompt, and Biome skips `.agents` so the files stay equal to the hashes in `skills-lock.json`. To
update them, run `npx skills@latest update` on a branch, check that `diff -r .agents/skills .claude/skills`
prints nothing, and read the diff before merging: a skill runs with the permissions of the session that
loads it.

