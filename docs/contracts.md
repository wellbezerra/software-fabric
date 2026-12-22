# Contracts, specs, models and ledger

## Contracts

Everything an agent hands to the factory, and everything the factory hands to an agent or writes as
state, has a versioned JSON Schema (2020-12) in `schemas/`:

- `packet.v1.json`: the packet the factory hands to an agent.
- `result.v1.json`: the result an agent hands back, with rules per role (implementer, validator,
  reviewer, pr-reviewer).
- `ledger-event.v1.json`: one event, one line of `docs/ledger/SPEC-NNN.jsonl`.

Every document carries `"schema": "<name>.v1"`. Valid examples, one per schema and per result role,
are in `schemas/examples/`.

```
npm run factory -- validate <file>...
```

`.json` files are one document, `.jsonl` files are checked line by line. Each problem is one line,
`<file>[:<line>] <JSON pointer> <message>`. Exit 0 all valid, 1 problems (including malformed JSON
or an unknown schema), 2 usage error or unreadable file.

## Specs

A spec is `docs/specs/SPEC-NNN-<slug>.md`: YAML-subset front matter (checked by `schemas/spec.v1.json`) and eight sections in a fixed order, with 1 to 8 acceptance criteria written as Given, When, Then. Start from `docs/specs/TEMPLATE.md`; it is not a spec and keeps its `{{...}}` placeholders.

`node scripts/factory.ts check [<file>...]` (`npm run check:specs`) checks the given files, or every `docs/specs/SPEC-*.md` when none is given. It prints one `<file>[:<line>] <message>` line per problem; exit 0 clean, 1 problems, 2 usage or unreadable file. `gate:fast` runs it after `check:docs`.

## Version

`node scripts/factory.ts version` prints the `name` and `version` of the repository `package.json` as one JSON line, `{"name":"<name>","version":"<version>"}`. It works armed or disarmed and writes nothing. An extra argument exits 2 with a line naming it and `usage: factory.ts version`; an unreadable `package.json`, or one without a string `name` and `version`, exits 1 naming the problem.

## Models

`models.yaml` holds the model of every role (`planner`, `implementer`, `validator`, `reviewer`, `pr-reviewer`) for each rail, `claude` and `openai`, with optional `effort` and `fallbacks`. Only the independence rule below reads `fallbacks`; no session runs on one. It also holds the `small`, `mid` and `large` tiers and the tier of each task. `schemas/models.v1.json` checks its shape and refuses unknown keys. `default_rail` picks the rail when none is given.

Independence rule: in each rail, no model (primary or fallback) of the validator, reviewer or pr-reviewer is a model of the implementer. The same holds for the `model` of the results of one spec. A test-recovery validator must differ from the implementer only; it may reuse the model of an earlier validator in a fresh session. An implementer result cannot list a path under `tests/acceptance/`, and in a pull request a commit that changes `tests/acceptance/` changes nothing else and only `tests/acceptance/<SPEC-NNN>/` for the `SPEC-NNN` in its subject scope (merge commits are skipped).

```
node scripts/factory.ts models check [--file <path>]
node scripts/factory.ts models get <role> [--rail <rail>]
node scripts/factory.ts independence <implementer-result> <other-result>...
```

`models check` (`npm run check:models`) reads `./models.yaml` without a file, prints one line per problem and runs in `gate:fast` after `check:specs`. `models get` prints one model. Exit 0 clean, 1 problems, 2 usage error, unreadable file, or unknown role or rail.

## Ledger verification

Run `npm run --silent factory -- ledger verify SPEC-NNN` to verify a spec's ledger.
Valid history exits silently with status 0. Invalid history reports the first invalid
line and exits 1. Usage errors and unreadable input exit 2. The SHA-256 links detect
broken history links. The ledger tip has no external authentication.

The factory starts disarmed with `armed: false` in `factory.yaml`. Only boolean
`true` enables transitions. Verification works in either configuration.

The factory records the Git HEAD and exit code of the fast and full gates run in a
clean checkout, and implementer deviations before validation. Every full gate records its
round. A nonzero gate blocks progress. After a failed full run, an implementation defect
returns to implementation; a test defect needs a corrected checkout and a fresh validator
assignment. Review requires a first-run pass with complete evidence for the tested HEAD.

An `update` object (`develop_sha`, 40 hex, and a non-empty sorted `files` list) may appear on a ledger
event and on a packet. An event with `update` is either the entry from `reviewing` or `awaiting_merge`
to `implementing` (role `planner`, model and tool `factory`, `sha` the reviewed head, no gate) or the
outcome of the update implementer from `implementing` to `reviewing` (`gate:full`, exit code 0, READY,
`sha` a merge commit whose parents are the entry `sha` then `develop_sha`) or `blocked`; both keep the
last full-gate round. Update outcomes are exempt from the `gate:fast` and VALIDATED rules. Verification
refuses an update from another state or role and a `reviewing` outcome that is not such a merge.
`reviewing` to `implementing` without `update` still needs CHANGES_REQUESTED.

## Checkpoints and context

`checkpoint.v1.json` defines `docs/checkpoints/SPEC-NNN.json`, a disposable projection of the
verified ledger with the fields `schema`, `spec`, `issue`, `state`, `tip`, `round` (or null) and `ts`
(the last event's timestamp). It holds no notes, prompts, results, credentials or other free text.

Only the factory writes it. Under the ledger lock, every successful append replaces the file
atomically through a temporary file in the same directory; a recovery batch publishes its final event
only. A rejected transition or a symbolic link on the checkpoint path changes nothing. If publication
fails after the append, the error names the committed tip and the ledger stays as written: run
`factory context SPEC-NNN`, and the next successful transition refreshes the file. Nothing replays an
event to repair a snapshot. The pre-commit hook refuses a staged checkpoint that differs from the
verified ledger. Historical ledgers are not backfilled.

```
node scripts/factory.ts context SPEC-019
node scripts/factory.ts context SPEC-019 --fields state,tip
```

`context` verifies the ledger on every call and derives its answer from it. A missing, malformed,
stale or forged checkpoint file is ignored and never written. It prints one compact JSON object with
the requested distinct fields in canonical order and exits 0. It works armed or disarmed. Argument
errors (invalid ID, empty, duplicate or unknown field, extra argument) exit 2; an absent or corrupt
ledger exits 1. Both print nothing on stdout.
