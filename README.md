# software-fabric

A software factory where AI agents take a spec from draft to a merged change, governed by code
instead of prompts: a deterministic `factory` CLI owns the spec state machine, agents only hand in
schema-validated results, and the owner releases only the critical gates.

## Rules and decisions

All rules live in [`AGENTS.md`](AGENTS.md), the single source for every AI tool (`CLAUDE.md` only
imports it). Each rule says how it is enforced. Architectural decisions are in
[`docs/adr/`](docs/adr/).

## Branches

- `develop`: every spec lands here first, merged by the factory once validation and PR review approve.
- `main`: production. It only receives release batches from `develop` (or hotfixes), reviewed by the owner.

## Gates

Install exactly what the lockfile says, then run a gate. Node 24 or later is required
(`.nvmrc`, `engines.node` and `engine-strict`).

```sh
npm ci
npm run gate:fast   # lint + docs check + type check + unit tests
npm run gate:full   # gate:fast, then integration tests, then acceptance tests
```

- `gate:fast` runs `lint` (Biome check with warnings as errors, which also bans `.only`, `.skip`
  and `@ts-ignore`), then `check:docs` (`AGENTS.md` rules table, tool adapters and ADRs; prints
  `<file>:<line>: <problem>` and exits 1 on drift), then `typecheck` (`tsc --noEmit`), then the unit tests.
- Both stop at the first failing step and exit non-zero. `npm run format` rewrites formatting
  locally and is not a gate.

Test layers and the time limit per case:

| Layer       | Folder                      | Limit |
| ----------- | --------------------------- | ----- |
| unit        | `tests/unit`                | 1 s   |
| integration | `tests/integration`         | 10 s  |
| acceptance  | `tests/acceptance/SPEC-NNN` | 10 s  |

## Git hooks

`npm ci` runs `prepare`, which sets `core.hooksPath` to `.githooks/` (a no-op outside git). The hooks need only `git` and `node`.

- `pre-commit` refuses: a commit on `main` or `develop` (a detached HEAD is allowed); a staged file
  above 20480 bytes (`package-lock.json` is exempt); a staged `.env*` file (except `.env.example`);
  text that looks like a secret (private key, GitHub token, Anthropic key, AWS access key,
  hard-coded credential; the message names the file and kind, not the text); and a lint
  suppression or `@ts-nocheck` in a `.ts`, `.tsx`, `.js` or `.mjs` file.
- `commit-msg` refuses a header that is not `type(scope)!: subject` (types: `feat`, `fix`, `docs`,
  `test`, `chore`, `refactor`, `perf`, `ci`, `build`, `revert`, `style`; at most 100 characters;
  git-generated `Merge`, `Revert`, `fixup!` and `squash!` headers pass) and AI attribution
  (a `Co-authored-by:` trailer naming an AI tool, "Generated with" such a tool, or a line starting
  with the robot emoji). Human co-authors are fine.

`git commit --no-verify` skips the hooks. The CI re-runs them over every commit of a pull request
with `node scripts/hooks/check-commit.ts --message <file> --files <path>...` (same lines, exit 1).

## CI and releases

Every pull request into, and every push to, `develop` or `main` runs `.github/workflows/ci.yml`:

- `gate`: `npm ci` and `npm run gate:full`.
- `commits` (pull requests only): `scripts/ci/check-pr-commits.ts` re-checks every commit of the pull
  request with the commit hook rules, so `--no-verify` cannot skip them. It takes `--target <branch>` (the pull request base);
  with `main`, a release pull request, only the protected-suite rule is skipped.
- `branch-policy` (pull requests into `main` only): the head must be `develop` or `hotfix/*`.

Both branches are protected by `.github/rulesets/develop.json` and `main.json`: no deletion, no
force push, a pull request, and the checks above. `npm run protection:check` exits 1 when GitHub
differs; `npm run protection:apply` updates the live rulesets (owner credentials only).

To release, the owner opens a pull request from `develop` into `main` and merges it. The release
workflow then runs `npm run release:plan`: the version comes from all commits since the last `vX.Y.Z`
tag (breaking change: major, `feat`: minor, else patch; the first release is `v0.1.0`). It creates
the tag and the GitHub Release with the `SPEC-NNN` list and the compare link. A re-run on a commit
that already has a release tag creates nothing.

### Owner-reviewed releases

`factory release prepare vX.Y.Z` and `factory release finalize vX.Y.Z` (exit 0 on completion, 1 on
refusal, 2 on usage error; diagnostics on stderr, a JSON result on stdout). The factory must be armed
(`armed: true`) and `GITHUB_APP_TOKEN` must be provided by the launcher; it is never printed. The
factory never approves and never merges into `main`: the owner approves the exact head and merges.

Configuration in `factory.yaml`, besides `github.owner`, `github.repo` and `github.appId`:

```yaml
release:
  owner: <login> # assignee, approver and merger of the release PR
  priority: <label> # priority label next to `release`
  milestone: M2 # milestone title, or an `M<n>` prefix of one
  status: In review # Project #6 Status (default "In review")
  sprint: Sprint 1 # Project #6 Sprint (defaults to project.sprint)
  issues: [20, 21] # extra batch issues (rules, decisions) to link
```

`prepare` (idempotent): reads the develop head, takes the commits since the previous `vX.Y.Z` tag
reachable from it, requires every `SPEC-NNN` in them to be merged in its verified ledger, and writes
the batch manifest `.factory/releases/vX.Y.Z.json` (commits, specs with issues, sorted batch issues,
sha256 digest; byte-stable for the same head). It then creates or reuses the single open develop to main PR titled `Release vX.Y.Z` (body: the changelog) and reconciles
the owner assignee, the `release` and priority labels, the milestone and the Project #6 Workspace,
Kind (`infra`), Status and Sprint. Last, every batch issue must be in the PR Development field
(`closingIssuesReferences`; body references do not count). Each missing link is reported on its own
line and prepare exits 1.

`finalize` refuses (exit 1, no tag, no label) while the PR is open, its base is not `main`, the manifest
is stale (head moved or the recomputed batch differs), the owner has no approving review on the exact
head, the PR was not merged by the owner, or Development links are missing. Otherwise it tags the
merge commit `vX.Y.Z` and adds the label `vX.Y.Z` to exactly the manifest spec issues.

Retry: finalize rereads the remote and reuses a tag at the merge commit and present labels. A tag at
another commit, or an issue outside the manifest carrying the version label, refuses. Re-running prepare
reuses the open PR and manifest and writes only what differs.

Code: `prepareRelease`, `finalizeRelease`, `releaseCommand` in `src/release/command.ts`, with an injected
`ReleaseAdapter` (`src/release/types.ts`).

Results: `prepare` prints `{version, pull, created, manifest, digest}`; `finalize` prints
`{version, pull, tag, tagCreated, labeled}` (`tag` is the commit SHA, `labeled` the issues labeled by that run).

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

## Models

`models.yaml` holds the model of every role (`planner`, `implementer`, `validator`, `reviewer`, `pr-reviewer`) for each rail, `claude` and `openai`, with optional `effort` and `fallbacks`. It also holds the `small`, `mid` and `large` tiers and the tier of each task. `schemas/models.v1.json` checks its shape and refuses unknown keys. `default_rail` picks the rail when none is given.

Independence rule: in each rail, no model (primary or fallback) of the validator, reviewer or pr-reviewer is a model of the implementer. The same holds for the `model` of the results of one spec. An implementer result cannot list a path under `tests/acceptance/`, and in a pull request a commit that changes `tests/acceptance/` changes nothing else and only `tests/acceptance/<SPEC-NNN>/` for the `SPEC-NNN` in its subject scope (merge commits are skipped).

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

## Local workflow

Use the factory CLI from a repository checkout. It starts disarmed. With
`armed: true` in `factory.yaml`, `new` creates a draft and its ledger event,
`next` issues an assignment, and `submit` processes its result. `status`
verifies the ledger and reports its state, tip, latest validation round, and
whether the factory is armed. It also works while disarmed.

```sh
node scripts/factory.ts new SPEC-014 local-example --title 'Local example' --milestone M2 --issue 42
node scripts/factory.ts status SPEC-014
# Edit the draft and send the challenge JSON to the owner.
node scripts/factory.ts challenge SPEC-014
# Pipe the external signer’s token output into node scripts/factory.ts approve SPEC-014.
node scripts/factory.ts next SPEC-014 --rail openai
# Run the assigned role and save its result.v1 JSON at the packet's result_path.
node scripts/factory.ts submit SPEC-014
# Repeat next and submit for validation and PR review as the ledger advances.
```

The owner signs the exact challenge JSON bytes (no trailing line feed) with Ed25519
outside the checkout. Bytes and signature are unpadded base64url joined with a period.
The challenge expires after 15 minutes and includes the ledger tip, exact spec digest,
and ordered protected paths.

The trusted factory process sets `FACTORY_OWNER_PUBLIC_KEY` to an absolute path
to the owner's Ed25519 public key in PEM format outside the checkout. Keep the
private key in the external signer. Supply the token only on stdin, with at most one terminal
newline. The factory verifies the signature and scope under the ledger lock and
records the spec digest on the approved event. Consuming the draft tip prevents
a replay from appending another approval.

Both `next` and `submit` refuse spec bytes that differ from the approved
digest, including changes to protected paths. Historical approval records without
a digest still verify as ledger history, but cannot start or advance work. PR
review approval moves the spec to `awaiting_merge`.

`next` prints a `packet.v1` object and stores it at
`.factory/packets/<id>/<tip>.json`, using the default rail from `models.yaml`
without `--rail`. A repeat at the same tip and HEAD reuses the packet. Put the matching result at the packet's
`result_path`, `.factory/results/<id>/<tip>.json`.

`submit` checks the assignment and result before running `gate:fast` for
implementation or `gate:full` for validation. A validation delivery can include
separate commits confined to that spec's acceptance directory; the factory tests
the exact delivery SHA. A blocked outcome records the attempt and exits 1. Use
`submit SPEC-NNN --failure implementation` or `--failure test` to classify a
blocked validation.

`new`, `status`, `approve`, and `submit` print status JSON. Gate logs and diagnostics go to
stderr. Exit 1 also indicates a refusal. Exit 2 reports usage errors or unreadable
required inputs.

## Run an assignment headless

`node scripts/factory.ts run <implementer|validator|pr-reviewer> SPEC-NNN --tool claude [--timeout-minutes N]`
runs the stored packet with `claude -p`. It needs an armed factory, an approved spec matching its
digest, the current packet, the same role and a `claude` rail. It never submits; it writes the
ledger only to block on the cost ceiling.

- Worktree: `.factory/worktrees/SPEC-NNN` at `base_sha`, created if absent, reused when its HEAD
  descends from it; clean but unrelated moves to it, dirty refuses.
- Settings: `.factory/runs/SPEC-NNN/<run>.settings.json` (`--settings`, `--model`, `--output-format json`,
  `--permission-mode dontAsk`). Edits only in packet `writes` and the result
  file; `.env*` reads, `git push`, `gh`, `curl`, `wget`, `WebFetch`, `WebSearch` denied. The prompt
  holds packet data only; the result goes to `<repo>/<result_path>`.
- Sandbox: the settings enable Claude Code's OS sandbox (`failIfUnavailable`, no network, no
  unsandboxed commands), so `node` and `npm` cannot bypass the denials. It needs bubblewrap and
  socat on Linux, or the run fails.
- Telemetry: on when `LANGWATCH_OTEL_ENDPOINT` is an http(s) URL, off when unset or blank. The child gets
  `CLAUDE_CODE_ENABLE_TELEMETRY`, `OTEL_EXPORTER_OTLP_ENDPOINT` and
  `OTEL_RESOURCE_ATTRIBUTES` (`factory.spec|role|tool|model`). `scripts/otel-headers.ts`
  (`otelHeadersHelper`) prints the bearer from `LANGWATCH_INGEST_KEY_FILE` (default
  `~/.config/langwatch/ingest-key`) only when the session endpoint equals the configured one,
  else `{}`. The key never appears in arguments, environment, records or output.
- Timeout: 60 min, or `--timeout-minutes 1..1440`; the process tree is killed.
- Record: `.factory/runs/SPEC-NNN/<run>.json`, `<run>` = `<tip>-<start UTC YYYYMMDDTHHMMSSZ>-<4 hex>-<role>`, one per run, never overwritten (`run-record.v1`) with times, `exit_status`, `outcome`, `failure`,
  `session_id`, tokens, `cost_usd`, `result_exists`, `result_valid`.
- Exit: 0 clean session with a valid result; 1 refusal or failure (stderr diagnostic, record written); 2 usage, including `--tool codex` (unsupported until SPEC-016).
- Code: `runCommand(..., { launcher })` takes a `Launcher` (`src/run/types.ts`).

## Cost ceiling

A spec's `budget` is a USD number or `default`; `default` reads `factory.yaml` `budgets.<kind>.<risk>`,
else the built-in factory 5, 10, 20 and product 3, 6, 12 (low, medium, high). The ceiling is that base
plus the owner raises in the ledger. Spend is the sum of `cost_usd` in `.factory/runs/SPEC-NNN/`;
a record without one counts 0 and is listed as unmeasured.

- `factory budget SPEC-NNN` prints `base_usd`, `raises`, `raised_usd`, `ceiling_usd`, `spend_usd`,
  `unmeasured_runs`, `unmeasured`, `remaining_usd`. It works disarmed.
- `factory run` refuses at spend >= ceiling. When a session reaches it, the ledger gets `blocked` with
  `failure: budget`, `spend_usd`, `ceiling_usd`, and the run exits 1.
- `factory raise-challenge SPEC-NNN --usd N` prints `budget.v1` (spec, issue, tip, spend_usd, ceiling_usd,
  raise_usd, nonce, expires). Sign it like approval; `factory raise SPEC-NNN` reads the token on stdin and
  records one event with `raise_usd` back to the blocked-from state. Then `next` and `run` again.
- Exit 0 done, 1 refusal, 2 usage. Types: `src/budget/types.ts`.

## Deliver a validated spec

Run `factory publish SPEC-NNN` in the clean, validated spec branch. With
`armed: true`, set `github.owner`, `github.repo` and the numeric `github.appId`
in `factory.yaml`. The checked-out repository's `origin` must match. The trusted
launcher supplies the short-lived GitHub App installation token through
`GITHUB_APP_TOKEN`. The App needs access to the configured repository with
Contents, Pull requests and Checks write permissions and Actions read access.
Publication pushes the exact validated commit without force and creates or
reuses its pull request into `develop` with `Closes #N`.

Submit the independent PR review with the published PR number and approved
head, then run `factory merge SPEC-NNN`. Merge verifies the ledger's validation,
full gate and independent approval at that head, plus GitHub Actions' successful
`gate` and `commits` checks from the repository's CI workflow. It posts
`factory/merge-gate` at that SHA, requests a protected squash merge conditioned
on the SHA, and records the verified merge in the ledger.

If GitHub or the ledger write is interrupted, retry the same command from the same
validated checkout; the factory verifies the branch, PR and merge state first. A
conflicting PR or changed head needs resolution. The commands return 0 on completion, 1 on
refusal and 2 for invalid usage.

## Synchronize Project #6

Enable synchronization in the armed checkout and keep the GitHub App
installation settings described above. The installation needs access to
Project #6 and permission to write repository issues and pull request metadata.

```yaml
project:
  enabled: true
  status:
    draft: Ready
  sprint: Sprint 1
  size: Small
  related:
    SPEC-014:
      - kind: epic
        title: M2 rollout
        milestone: M2
      - kind: task
        title: Coordinate rollout
        milestone: M2
        issue: 43
```

Run `factory sync SPEC-NNN` to reconcile verified local ledger state with the
configured repository. The spec's front-matter issue number must resolve to an
existing issue. Each related task, decision or epic uses its explicit issue
number or its exact title and GitHub milestone. For a milestone code such as
`M2`, the factory also accepts a GitHub title prefixed by that code. An ambiguous
match refuses synchronization. A declared title and milestone with no match
creates one issue and places it on Project #6.

The workspace is `software-factory`. The default Status maps draft to Ready,
approved and implementing to In progress, validating, reviewing and
awaiting_merge to In review, blocked to Blocked, and merged to Done. Override
individual states with `project.status`. When configured, Sprint and Size must
match the project's fields and options. Pull requests inherit their issue's
labels and milestone and include the owner as an assignee. An implementation
PR needs `Closes #N`. A spec-text PR uses the issue's linked development branch
and leaves the issue open.

The CLI synchronizes after local transitions, including blocked outcomes, and
after publication and merge. If synchronization fails after the local action,
the ledger keeps the recorded outcome and the command exits 1. Resolve the
reported prerequisite and run `factory sync SPEC-NNN` to reread the ledger and
remote state and continue reconciliation. The explicit command exits 0 on
completion, 1 on refusal or failure and 2 for invalid usage.
