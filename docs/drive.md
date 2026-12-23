# Drive a spec to develop

`node scripts/factory.ts drive SPEC-NNN [--recover test|implementation [--escalate]] [--rail <role>=<rail>]...` loops assignment, headless run and
submission, then publish and merge, until the spec is merged into `develop` or a stop. It needs an armed
factory and never approves, raises a budget, merges into `main` or force pushes.

## Spec checkout

- Drive works in `.factory/worktrees/SPEC-NNN` on branch `spec/NNN-<slug>`; the slug is the spec file name
  without `SPEC-NNN-` and `.md`.
- First use: the checkout is created from `HEAD` of the main checkout and the verified ledger is copied
  into it. After that the checkout ledger is authoritative.
- Drive refuses (exit 1) when the main ledger is not a byte prefix of the checkout ledger, or when the
  checkout is not a worktree on that branch. The main checkout files, branch and ledger are never written.
- Every `next`, `run`, `submit`, `publish`, `merge` and `sync` step uses the checkout as the factory root,
  so the commits made there are the delivery. When the root is `.factory/worktrees/SPEC-NNN`, `factory run`
  uses the root itself as the session directory. The write policy still applies, and the factory files are guarded: any change under `.factory/` during
  the session other than the packet `result_path` (runs, packets, settings, other results; additions, edits
  and deletions, compared by size and hash) is a write violation. A session that changes the ledger, whatever
  way it ends (success, non-zero exit, timeout, spawn error), fails the run naming the ledger, and the
  original ledger bytes are restored.

## Steps

| Ledger state                  | Step                                           |
| ----------------------------- | ---------------------------------------------- |
| `draft`                       | stop, exit 0, `awaiting_owner_approval`        |
| `approved`, `implementing`    | implementer                                    |
| `validating`                  | validator                                      |
| `reviewing`                   | `publish`, then pr-reviewer                    |
| `awaiting_merge`              | `merge`                                        |
| `merged`                      | re-check the merge, retry the issue close, stop, exit 0 |
| `blocked`                     | stop, exit 1, naming the failure; one recovery step with `--recover` |

A role step is `next`, `run` and `submit`. The rail of a role comes from `--rail <role>=<rail>` (roles
`implementer`, `validator`, `pr-reviewer`; rails `claude` or `openai`) or else the `models.yaml` default,
and a stored assignment keeps its rail. `claude` runs Claude Code, `openai` runs Codex. The independence
checks of `next` and `submit` apply unchanged, so a validator or pr-reviewer on the implementer's model
refuses.

## Update of a conflicting branch

Before each `publish` and `merge` step, drive reads develop's head D with the transport's
`branchHead('develop')` and test-merges D into the spec HEAD in a temporary worktree; the spec checkout
never changes and drive never fetches. No remote develop, or a clean merge, changes nothing.

- D missing from the local repository: exit 1, `develop head <D> is not in the local repository; fetch develop`.
- A conflict (the paths git leaves unmerged) outside the spec's Expected files: exit 1,
  `SPEC-NNN conflicts with develop <D> outside its Expected files: <paths>; the owner decides the scope`.
- Otherwise drive appends `reviewing` or `awaiting_merge` to `implementing` with `update`
  `{develop_sha, files}` (role `planner`, model and tool `factory`) and prints step `update`
  (role `orchestrator`, tool `factory`). The implementer session that follows gets an update packet
  (see docs/workflow.md); `run` starts its merge first and undoes it when nothing is delivered, and drive settles the checkout the same way before it submits a saved result; the round limit never stops it and it starts no validation round.
- A green update returns to `reviewing`: drive pushes the merge commit M to the same PR, runs the
  pr-reviewer on M and merges M, with no validator session. A red or BLOCKED update is `blocked` and stops
  with exit 1; only `--recover implementation` recovers it.

## Output

One JSON line per step on stdout, diagnostics on stderr:

```json
{"spec":"SPEC-009","step":"validator","role":"validator","tool":"claude","state_before":"validating","state_after":"reviewing","exit_code":0}
```

`publish` and `merge` have role `orchestrator` and tool `factory`. `resumed: true` marks a saved result
submitted without a session, and `failure` the reason of a failed step. A stop that comes from the ledger
state alone (an owner gate aside) prints only on stderr; a run that starts on a merged spec prints one
`merged` line.

## Stops and exit codes

- `blocked` (implementation, test, budget or any other failure) stops with exit 1 and names it. Without
  `--recover`, drive never moves out of it and starts no session. With `--recover test|implementation` it runs
  one recovery step from `blocked`; a test recovery validator may reuse an earlier validator's model in a fresh session but never the implementer's (`next --recover`, the session of the validator or implementer, `submit`;
  see docs/workflow.md) and then the normal loop; if that step ends blocked again, drive stops. Drive never
  picks the class itself. `--recover test --escalate` passes `--escalate` to that recovery step only (the validator runs on the rail's large tier model; see docs/workflow.md); later steps use the rail's normal models. `--escalate` without `--recover test` exits 2. `--recover` applies only to the block present when drive starts, not to a block that arises later in the same invocation. A budget block is refused before any step line (exit 1, naming the budget); only the owner raise recovers it. The not-converging stop below also applies before a recovery step that would start, or can only lead to, round 3. A bad class or a
  missing value exits 2.
- Not converging, exit 1: before any role step whose delivery would start validation round 3, that is, before
  the implementer when two full-gate rounds are already recorded, and before the validator of a round 3. A
  round advances when a PR review requests changes (reviewing, implementing, validating again), which is how
  drive reaches the limit. Also before the 21st step of one invocation.
- A failed session, a refused step or a failed Project sync stops with exit 1.
- Exit 0 at `merged` or the owner gate, 1 on any stop or refusal, 2 on invalid usage.

## Resume

A rerun continues from the ledger state. Before assigning a role, drive looks for the saved result of the
current assignment: a file at the packet `result_path` that validates against `result.v1`, names the spec,
role and model of the packet and was written at the checkout `HEAD`. If it exists, drive submits it
without a new session. A ledger transition is made once per tip, and `publish` and `merge` are idempotent,
so no event is written twice. Before a pr-reviewer session, drive has run `publish` in the same invocation, keeps the PR number it returns and passes it to the session as `--pr N`; a saved reviewer result that drive resumes starts no session and runs no `publish`, so it needs no number. Before submitting a saved result, drive refuses (exit 1) when the spec
checkout is dirty: `git status --porcelain --untracked-files=all` lists any path other than the ledger
(compared by equality); gitignored files such as `.factory/` and `node_modules` do not count. A result
file for the current packet that is not usable (not `result.v1`, or `spec`, `role`, `model` or
`head_sha` not matching the packet and the checkout `HEAD`) stops drive with exit 1, naming the file
and the reason: the schema errors, or which fields mismatch. It is not submitted and drive never falls
through to `next`; remove the file and rerun drive to start a new session. A timeout, non-zero exit or
spawn error without tampering may resume.

If an implementer committed before losing its result, the next invocation starts a fresh
session on that commit. The original packet and base SHA stay fixed. The checkout must be
clean and the full history since the base must stay within the assigned writes. Outside changes
cannot be justified by a quarantined result. The new result must cover the whole assignment.

Quarantine: when `factory run` finds tampering after a session (write violations, `.factory` file changes
or a ledger change), it moves the result file to `.factory/quarantine/SPEC-NNN/<tip>-<stamp>-<hex>-<role>.json`
before failing (an invalid result is moved the same way), so a tampered run never leaves a resumable result and a rerun starts a fresh session. Run
records play no part in resume. Quarantine also applies when the launcher itself fails: the evidence is computed before the error is rethrown. Residual risk: if the drive process is killed mid-session, no post-session
check ran, so tampering in that window is limited to what the dirty check and `submit`'s own write checks
catch, and gitignored writes there are not detected.

Dependencies: when drive creates the checkout and the main root has `node_modules`, it symlinks it into the
checkout (an ignored entry, added to the repository's `info/exclude` as `/node_modules`), so gates run. Because the link points into the main checkout, the factory also walks the link target before and after each session (`lstat` size and mtime, nested symlinks not followed; about 60 to 80 ms for this repository's 11k entries) and reports any change as a write violation on `node_modules/...`, which quarantines the result. The tool sandboxes also deny writes outside the session directory by real path; the walk is the factory's own check, not the sandbox's. A write that restores size and mtime, or a process that escapes the group, remains a residual risk.

Code: `driveCommand(root, schemas, args, { launcher, transport, ... })` in `src/drive/`. Launchers, the
GitHub transport, the step limit and Project sync are injectable for offline tests.

## Offline use

Module `src/drive/index.ts`:

```ts
driveCommand(root: string, schemas: SchemaSet, args: string[], options?: DriveOptions): Promise<DriveOutcome>
```

`args` is `[ 'SPEC-NNN', '--rail', '<role>=<rail>', ... ]`, without the word `drive`. A usage error rejects with a
`LedgerError` whose `exitCode` is 2; every other refusal or stop resolves with `exitCode` 1.

`DriveOptions`, all optional:

- `launcher`: replaces the process that starts `claude` or `codex` (receives the launch spec, returns the outcome).
- `exporter`: replaces the Codex trace exporter.
- `env`: environment given to sessions (default `process.env`).
- `now`: clock for run records.
- `transport`: replaces the GitHub transport used by `publish` and `merge`.
- `token`: GitHub App token for the real transport.
- `sync`: `(root, id, token?) => Promise<number>`, Project sync after a ledger change; 0 is success.
- `stdout`: receives each step line with its newline (default stdout).
- `stderr`: receives diagnostics (default stderr).
- `maxSteps`: step limit of one invocation (default 20).

`DriveOutcome` is `{ exitCode: 0 | 1, steps: StepLine[] }`, where `steps` holds the printed lines
(`spec`, `step`, `role`, `tool`, `state_before`, `state_after`, `exit_code`, optional `resumed`, `failure`).

`step` values: `implementer`, `validator`, `publish`, `pr-reviewer`, `merge`, `update`; and for terminal reports
`awaiting_owner_approval` (draft) and `merged` (started already merged).

Block classes: drive submits validator results without `--failure`, so a rejected validation or a failed
full gate blocks without a class. A test-bug or implementation-bug class comes only from a manual
`factory submit SPEC-NNN --failure test|implementation` of a rejected validator result (see
[Local workflow](workflow.md)); drive stops on it with exit 1. A cost block is `failure: budget`
([budget](budget.md)). To reach `reviewing`, a validator result needs `criteria` entries for exactly the
spec's own ACs, each once, all `pass` (or `deferred` where the spec declares it), and a green full gate.

Shapes a fake needs (see also [run](run.md) and [delivery](delivery.md)):

```ts
import { loadSchemas } from '../src/contracts/index.ts'; // loadSchemas(schemaDir: string): SchemaSet; use <repo>/schemas
type Launcher = (spec: LaunchSpec) => Promise<LaunchOutcome>;
interface LaunchSpec { command: string; args: string[]; cwd: string; env: Record<string, string>; timeoutMs: number }
interface LaunchOutcome { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError?: string }
interface DeliveryTransport {
  verifyIdentity(config: GitHubConfig): Promise<void>;
  branchHead(branch: string): Promise<string | null>;
  push(branch: string, sha: string): Promise<void>;
  findPullRequests(branch: string): Promise<PullRequest[]>;
  createPullRequest(branch: string, body: string): Promise<PullRequest>;
  pullRequest(number: number): Promise<PullRequest>;
  requiredChecks(pr: PullRequest): Promise<RequiredCheck[]>;
  postMergeGate(sha: string): Promise<void>;
  merge(number: number, sha: string): Promise<void>;
  verifyMerge(pr: PullRequest): Promise<boolean>;
}
```

```ts
interface GitHubConfig { owner: string; repo: string; appId: number } // from factory.yaml `github`
interface PullRequest {
  number: number; headRepository: string; baseRepository: string; // "owner/repo"
  headRef: string; baseRef: string; headSha: string;
  body: string | null; state: 'open' | 'closed'; merged: boolean; mergeSha: string | null;
}
interface RequiredCheck { name: string; headSha: string; trusted: boolean; conclusion: string | null }
```

Rules a fake must satisfy (`src/github/policy.ts`):

- `publish`: `findPullRequests` returns at most one open PR; the PR from `findPullRequests`, `pullRequest` or
  `createPullRequest` has `headRepository` and `baseRepository` equal to `owner/repo` (case-insensitive),
  `baseRef` `develop`, `headRef` the spec branch `spec/NNN-slug`, `headSha` the checkout HEAD, a `body` line
  `Closes #<issue>`, `state` `open` and `merged` false. `branchHead` returns the HEAD sha (else `push` is
  called and `branchHead` must then return it).
- `merge`: `pullRequest(n)` obeys the same rules for the reviewed PR number `n`. While not merged,
  `findPullRequests` returns exactly that PR, and `requiredChecks` returns exactly one check named `gate`
  and one named `commits`, each `trusted`, with `headSha` the HEAD and `conclusion` `success`. After
  `merge`, `pullRequest` returns `state` `closed`, `merged` true and a 40-hex `mergeSha`, and
  `verifyMerge` returns true.
- `verifyIdentity` must resolve; `postMergeGate` and `push` may do nothing.
- The origin remote of the checkout must be `https://github.com/<owner>/<repo>`, and `factory.yaml` needs
  `github.owner`, `github.repo` and `github.appId`.

A launcher writes the role's `result.v1` JSON at `<cwd>/<packet result_path>` (`.factory/results/<id>/<tip>.json`)
and returns `stdout` with a Claude Code result document (`{"type":"result","is_error":false,...}`) for `claude`,
or Codex JSONL with a `turn.completed` event for `codex`.

## Checkpoint in the spec checkout

The factory publishes `docs/checkpoints/SPEC-NNN.json` after each transition, next to the ledger. A
generated checkpoint of the active spec does not count as a dirty file for resume or gates. A session
that changes it has the original bytes restored and its run fails; other dirty files are still refused.

## Models come from the factory checkout

Drive takes every assignment model, the escalation model (`tiers.large`) and the default rail from the `models.yaml` of the checkout where it runs, never from the spec worktree. A missing or invalid factory `models.yaml` exits 1 naming its path, before any session or ledger write.
