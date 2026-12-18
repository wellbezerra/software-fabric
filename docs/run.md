# Run an assignment headless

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
