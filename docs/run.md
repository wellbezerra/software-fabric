# Run an assignment headless

`node scripts/factory.ts run <implementer|validator|pr-reviewer> SPEC-NNN --tool <claude|codex> [--timeout-minutes N] [--pr N]`
runs the stored packet with `claude -p` or `codex exec`. It needs an armed factory, an approved spec matching its
digest, the current packet, the same role and a matching rail: `claude` for `--tool claude`, `openai` for
`--tool codex`. A mismatch refuses before any session. It never submits; it writes the
ledger only to block on the cost ceiling.

- Worktree: `.factory/worktrees/SPEC-NNN` at `base_sha`, created if absent, reused when its HEAD
  descends from it; clean but unrelated moves to it, dirty refuses. When the root already is that
  directory (the spec checkout of `factory drive`, see `docs/drive.md`), it is the session directory; there `.factory/` (other than the result file) and the ledger are guarded, and a changed ledger is restored (a ledger the session created is removed) and fails the run, also when the launcher rejects. On any tampering the result file moves to `.factory/quarantine/<id>/` (see `docs/drive.md`).
- Settings: `.factory/runs/SPEC-NNN/<run>.settings.json` (`--settings`, `--model`, `--output-format json`,
  `--permission-mode dontAsk`). Edits only in packet `writes` and the result
  file; `.env*` reads, `git push`, `gh`, `curl`, `wget`, `WebFetch`, `WebSearch` denied. The prompt
  holds the role skill (see `docs/skills.md`) and packet data, plus a short Recovery section when the packet has `recover` (a test recovery must deliver a new acceptance suite and commit it; an implementation recovery must fix the implementation from the last ledger event); the result goes to `<repo>/<result_path>`.
- Sandbox: the settings enable Claude Code's OS sandbox (`failIfUnavailable`, no network, no
  unsandboxed commands), so `node` and `npm` cannot bypass the denials. It needs bubblewrap and
  socat on Linux, or the run fails.
- Telemetry: on when `LANGWATCH_OTEL_ENDPOINT` is an http(s) URL, off when unset or blank. The child gets
  `CLAUDE_CODE_ENABLE_TELEMETRY`, `OTEL_EXPORTER_OTLP_ENDPOINT` and
  `OTEL_RESOURCE_ATTRIBUTES` (`factory.spec|role|tool|model|skill_version`). `scripts/otel-headers.ts`
  (`otelHeadersHelper`) prints the bearer from `LANGWATCH_INGEST_KEY_FILE` (default
  `~/.config/langwatch/ingest-key`) only when the session endpoint equals the configured one,
  else `{}`. The key never appears in arguments, environment, records or output.
- Process group: when the session ends (exit, error or timeout) the factory kills the whole process group
  (SIGKILL, ignoring ESRCH) before any check, so a background child cannot write afterwards. A process that
  escapes its group with `setsid` is a residual risk, mitigated by the tool sandbox.
- Pull request: `pr-reviewer` accepts `--pr N` (a positive integer) and the prompt then gets a `Pull request: #N` line, because `result.v1` needs `pr` and the session cannot call `gh`; without it the prompt has no such line. `--pr` for another role, or an invalid value, exits 2 and starts no session. `factory drive` passes the number returned by `publish`.
- Timeout: 60 min, or `--timeout-minutes 1..1440`; the process tree is killed.
- Record: `.factory/runs/SPEC-NNN/<run>.json`, `<run>` = `<tip>-<start UTC YYYYMMDDTHHMMSSZ>-<4 hex>-<role>`, one per run, never overwritten (`run-record.v1`; on a name collision the write retries with a fresh suffix, up to 8 times, then fails loudly; the cost is reported in the error message but not recorded) with times, `exit_status`, `outcome`, `failure`, `stderr_tail` (failed runs only: last 4000 characters of the child's stderr with token shapes and secret environment values replaced by `[redacted]`; omitted when empty; `factory drive` appends its last line to the failure message),
  `session_id`, `input_tokens`, `cached_input_tokens`, `output_tokens`, `cost_usd`, `last_message` (Codex: the last `agent_message` text, at most 2000 characters, else null), `write_violations`, `skill`,
  `result_exists`, `result_valid`; `tool` is `claude` or `codex`.
- Estimated spend: when the spec has estimated runs, `factory run` and `factory drive` print the `factory budget` warning on stderr at the budget check, before the session.
- Lock: `.factory/locks/SPEC-NNN.lock` is held from the budget check through the record (see `docs/budget.md`); in the spec checkout of `factory drive` it is a `.factory/` file that stays unchanged during the session, so it is not a violation.
- Invalid result: when the session ends with a result file that is not `result.v1`, or whose `spec`, `role`, `model` or `head_sha` does not match the packet and the worktree `HEAD`, the run fails with a failure naming the problem (the schema errors, or the mismatched fields) and the file moves to `.factory/quarantine/<id>/`, so no stale invalid result remains.
- Exit: 0 clean session with a valid result; 1 refusal or failure (stderr diagnostic, record written); 2 usage.
- Write policy (both tools): after the session the factory lists the paths changed in the worktree since
  the session started (HEAD captured before it): committed, staged, unstaged and untracked, not
  gitignored. Any path matching no packet `writes` glob fails the run with exit 1; the record's
  `write_violations` and the diagnostic list them. The Claude sandbox confines writes to the worktree,
  not to the globs, and `git add` with force cannot be fully denied by prefix rules, so this check is
  the enforcement.
- Update packet: the prompt gets an Update section naming the develop SHA, the files and the task, and
  the Claude settings no longer allow `git merge`. Right before the session `run` returns the checkout to
  `base_sha` (HEAD, index and tracked files reset, untracked files deleted, ledger and checkpoint bytes kept) and
  starts the merge of the develop SHA with no commit and no hooks, so the session starts with `MERGE_HEAD` at
  the develop SHA and exactly the `update` files unmerged; otherwise `run` refuses with
  `cannot start the update merge of <D>: <reason>`, with no session and no ledger event. After the session,
  before it lists the changes, `run` returns to base when HEAD is still at `base_sha`, or else deletes each listed
  file that HEAD no longer has; a run that leaves no result to submit also returns to base. The merge brings
  paths outside the `writes`; those equal to git's automatic merge are not violations. A delivery that is not the checked merge of `base_sha` and
  the develop SHA fails the run with a message starting `update delivery` and its result is quarantined
  (docs/workflow.md).
- Code: `runCommand(..., { launcher, exporter })` takes a `Launcher` and a `TraceExporter` (`src/run/types.ts`).

## Codex (`--tool codex`)

- Command: `codex exec -m <packet model> -s workspace-write -C .factory/worktrees/SPEC-NNN --json --ephemeral
  --add-dir <dir of result_path> --add-dir <absolute git dir> --add-dir <absolute common git dir> <prompt>`
  (the git dirs let the session commit in a drive worktree, whose `.git` points into the repository; equal dirs
  are passed once; if git cannot resolve them the run fails before any session). Never `--dangerously-bypass-approvals-and-sandbox`,
  `danger-full-access`, `--cloud` or `--remote`. The prompt is the same packet-only prompt. No settings file.
- Usage: `session_id` is the `thread_id` of `thread.started`; tokens come from the last `turn.completed`
  `usage` (`input_tokens` includes `cached_input_tokens`). No `turn.completed` fails the run
  (`codex output has no turn.completed event`). Failure diagnostics are those of Claude with `codex`
  in place of `claude`.
- Prices: `factory.yaml` `prices.<model>` with `input_usd_per_mtok`, `output_usd_per_mtok` and optional
  `cached_input_usd_per_mtok` (cached tokens use the input price without it).
  `cost_usd = ((input - cached) * input + cached * cached_price + output * output) / 1e6`, rounded to six
  decimals. A model without a price gets `cost_usd: null`, which is charged `budget.unmeasured_run_usd` (see `docs/budget.md`). A malformed
  `prices` entry refuses the run before any session.
- Telemetry: same condition as Claude (`LANGWATCH_OTEL_ENDPOINT` set). After the session and the record,
  the factory process POSTs OTLP/HTTP JSON to `<endpoint>/v1/traces` with one span `factory.run` and
  attributes `factory.spec|role|tool|model|input_tokens|cached_input_tokens|output_tokens|cost_usd|exit_status|outcome`
  (null values omitted), header `Authorization: Bearer <key>`. The key is read by the factory from
  `LANGWATCH_INGEST_KEY_FILE` (default `~/.config/langwatch/ingest-key`); the Codex child gets no
  `LANGWATCH_*`, `OTEL_*` or token variables. A missing key file or collector failure adds a warning to
  `RunOutcome.warnings` and stderr; the outcome and exit code do not change.
- Budget: SPEC-015 refusal and the block after a crossing apply as for Claude.

## Models root

`runCommand` checks the stored packet against the `models.yaml` of `options.modelsRoot` (default: its own root). Drive sets it to the factory checkout (SPEC-046).
