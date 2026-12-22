# software-fabric

A software factory in which AI agents take a spec from draft to a merged change, governed by code
instead of prompts.

- **The factory is code.** A deterministic CLI, `factory`, owns the state of every spec. It assigns
  the work, runs the gates, opens the pull request and merges it.
- **Agents hand in results.** Claude Code or Codex sessions write the code, the tests and the
  reviews, and return JSON that a schema checks. They never write state.
- **The owner holds the gates.** Only the owner approves a spec, raises its budget or releases to
  production.

[ADR 0001](docs/adr/0001-governance-in-code.md) records the principles behind this design.

## How a spec becomes a merged change

A spec is one Markdown file with one objective and 1 to 8 acceptance criteria. These are its main
paths. Two short waits, `approved` and `awaiting_merge`, are left out of the diagram:

```mermaid
stateDiagram-v2
    draft --> implementing: signed
    implementing --> validating: passes
    validating --> reviewing: passes
    reviewing --> merged: approved
    reviewing --> implementing: findings
    implementing --> blocked: fails
    validating --> blocked: fails
    blocked --> implementing: recovery
    blocked --> validating: recovery
```

| State                      | Who acts                | What happens                                                                                                            |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `draft`                    | Planner, then the owner | The planner writes the spec. The owner signs its exact text                                                             |
| `approved`, `implementing` | Implementer             | Writes the code, its unit and integration tests and the docs, only in the files the spec lists                          |
| `validating`               | Validator               | Writes acceptance tests from the spec alone. Its instructions forbid reading the code. All must pass on their first run |
| `reviewing`                | PR reviewer             | The factory opens the pull request into `develop`. The reviewer approves it or asks for changes                         |
| `awaiting_merge`           | The factory             | Merges the reviewed commit once CI is green on it                                                                       |

Not every spec goes straight through:

- Review findings send it back to `implementing`, and it is validated again. `drive` stops before a
  third validation round.
- A conflict with `develop` in the spec's own files also sends it back, only to merge `develop` into
  its branch. When the full gate is green, it returns straight to `reviewing`. A conflict in any
  other file stops `drive` for the owner to decide.
- A red gate or a failed validation moves it to `blocked` until someone chooses the recovery.
- A spent budget blocks it too, until the owner signs a raise. It then returns to the state it left.

Four safeguards apply to every spec:

- The validator and the PR reviewer run on a different model from the implementer's.
- Each agent session runs headless, in a sandbox and in the spec's own worktree. A change outside
  the files it was given fails the run.
- Each spec has a cost ceiling in USD. A session that reaches it blocks the spec.
- Each transition is one line of the spec's ledger, chained by hash to the line before. The ledger
  stays on the machine that runs the factory.

## Status

One command, `factory drive`, takes an approved spec all the way into `develop`. The factory is used
to build itself, and so far it delivers changes to this repository only.

- **Rails.** A rail is one provider's set of models. `claude` (Claude Code) is the default. `openai`
  (Codex) is implemented, but its full run is still to be verified
  ([#183](https://github.com/wellbezerra/software-fabric/issues/183)).
- **Not built yet.** Adopting a product repository
  ([#33](https://github.com/wellbezerra/software-fabric/issues/33)), a coverage floor
  ([#29](https://github.com/wellbezerra/software-fabric/issues/29)), architecture rules and security
  scans ([#30](https://github.com/wellbezerra/software-fabric/issues/30)), and memory shared between
  tools ([#26](https://github.com/wellbezerra/software-fabric/issues/26)).
- **Progress.** See the [milestones](https://github.com/wellbezerra/software-fabric/milestones), the
  [open bugs](https://github.com/wellbezerra/software-fabric/issues?q=is%3Aissue%20state%3Aopen%20label%3Abug)
  and the [releases](https://github.com/wellbezerra/software-fabric/releases).

## Requirements

| To do this              | You need                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Work on this repository | Node 24 or later and Git                                                                                                    |
| Approve a spec          | An Ed25519 key pair, kept outside the checkout                                                                              |
| Run agent sessions      | Claude Code (`claude`) or Codex (`codex`), logged in. On Linux, the Claude Code sandbox also needs `bubblewrap` and `socat` |
| Publish and merge       | A GitHub App installed in the repository and a short-lived installation token                                               |

## Quick start

```sh
git clone https://github.com/wellbezerra/software-fabric.git
cd software-fabric
npm ci              # installs the lockfile and the Git hooks
npm run gate:fast   # static checks and unit tests
```

These commands need no credentials:

```sh
node scripts/factory.ts check                   # checks every spec in docs/specs
node scripts/factory.ts models get implementer  # prints the model of a role
```

`npm run factory -- <command>` is the same as `node scripts/factory.ts <command>`.

## Deliver a spec

```sh
# 1. On a branch of your own, create the draft, write it, check it and commit it
git switch -c draft-101
node scripts/factory.ts new SPEC-101 my-change --title 'My change' --milestone M5 --issue 42
node scripts/factory.ts check docs/specs/SPEC-101-my-change.md
git add docs/specs && git commit -m 'docs(SPEC-101): add the spec'

# 2. The owner signs the challenge with an external signer and returns the token
node scripts/factory.ts challenge SPEC-101 > /tmp/challenge.json
your-signer /tmp/challenge.json | node scripts/factory.ts approve SPEC-101

# 3. Implement, validate, publish, review and merge
node scripts/factory.ts drive SPEC-101
```

- Do not skip the commit. `drive` works in a separate checkout that starts from your `HEAD`, on a
  new branch, `spec/101-my-change`. Do not use that name for your own branch.
- Steps 2 and 3 need the environment variables listed under [Configuration](#configuration).
- The challenge expires after 15 minutes. Once the spec is approved, the factory refuses any text
  that differs from the signed one.
- `drive` prints one JSON line per step. When it stops, it says why, and running it again continues
  from the ledger. For now it also stops at the merge while CI is still running
  ([#123](https://github.com/wellbezerra/software-fabric/issues/123)). Run it again when CI is
  green.
- A `blocked` spec needs a decision. `drive SPEC-101 --recover implementation` sends it back to the
  implementer. After a failed validation, `--recover test` can ask a new validator for a new
  acceptance suite instead. A spent budget needs a raise, not a recovery.

[Local workflow](docs/workflow.md) describes the token format and the manual steps.
[Drive a spec to develop](docs/drive.md) describes every stop and recovery.

## Commands

| Command                                                         | What it does                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------- |
| `new`, `check`, `challenge`, `approve`                          | Create, check and approve a spec                               |
| `drive`                                                         | Runs every remaining step of an approved spec                  |
| `next`, `run`, `submit`, `publish`, `merge`                     | The same steps, one at a time                                  |
| `status`, `context`, `ledger verify`                            | Read and verify the state of a spec                            |
| `budget`, `raise-challenge`, `raise`                            | Show the cost of a spec and raise its ceiling                  |
| `release prepare`, `release finalize`                           | Prepare and finish a production release                        |
| `sync`                                                          | Copies the state of a spec to a GitHub project                 |
| `models`, `skills check`, `validate`, `independence`, `version` | Check the configuration and the documents that agents exchange |

A command exits 0 when it is done, 1 when it refuses or fails, and 2 on invalid usage or an
unreadable input.

## Configuration

| Where                      | What it sets                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `factory.yaml`             | `armed`, the switch without which the factory changes no state; the GitHub repository and App; optional budgets, prices, release and project settings |
| `models.yaml`              | The model of each role on each rail                                                                                                                   |
| `FACTORY_OWNER_PUBLIC_KEY` | Absolute path to the owner's public key, outside the checkout. `approve` and `raise` need it                                                          |
| `GITHUB_APP_TOKEN`         | The App installation token. `drive`, `publish`, `merge`, `sync` and `release` need it. Agent sessions never receive it                                |
| `LANGWATCH_OTEL_ENDPOINT`  | Optional. Where agent sessions send telemetry. It also needs an ingest key; see [Run an assignment headless](docs/run.md)                             |

## Gates and tests

```sh
npm run gate:fast   # lint; docs, specs and models checks; type check; unit tests
npm run gate:full   # gate:fast, then integration and acceptance tests
```

Both stop at the first failing step. CI runs `gate:full` on every pull request into `develop` or
`main`. `npm run format` fixes the formatting.

| Test layer  | Folder                      | Limit per case |
| ----------- | --------------------------- | -------------- |
| unit        | `tests/unit`                | 1 s            |
| integration | `tests/integration`         | 10 s           |
| acceptance  | `tests/acceptance/SPEC-NNN` | 10 s           |

## Branches and releases

- `develop` is the default branch. Changes land there by pull request.
- `main` is production. It receives batches from `develop`, or an urgent fix from a `hotfix/*`
  branch, by a pull request that the owner reviews. Merging it publishes a GitHub Release.

## Repository layout

| Path                                 | Contents                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| `src/`, `scripts/`                   | The `factory` CLI and the checks of this repository                            |
| `schemas/`                           | JSON Schemas of specs, packets, results, ledger events, checkpoints and models |
| `skills/`                            | How each role works                                                            |
| `docs/specs/`                        | The specs. `factory new` starts one from `TEMPLATE.md`                         |
| `docs/adr/`                          | Architectural decisions                                                        |
| `tests/`                             | Unit, integration and acceptance tests                                         |
| `.agents/skills/`, `.claude/skills/` | Third-party skills for work on this repository, pinned in `skills-lock.json`   |
| `.githooks/`, `.github/`             | Git hooks, CI, the release workflow and the branch protection rules            |

## Rules and documentation

[`AGENTS.md`](AGENTS.md) holds every rule, for people and agents, and says how each one is enforced.
Read it before you change anything.

- [Local workflow](docs/workflow.md)
- [Drive a spec to develop](docs/drive.md)
- [Run an assignment headless](docs/run.md)
- [Role skills](docs/skills.md)
- [Contracts, specs, models and ledger verification](docs/contracts.md)
- [Cost ceiling](docs/budget.md)
- [Deliver a validated spec](docs/delivery.md)
- [CI and releases](docs/releases.md)
- [Synchronize Project #6](docs/project-sync.md)
- [Git hooks](docs/hooks.md)
