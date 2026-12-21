import type { Packet, WorkRole } from '../workflow/assignment.ts';

export type { Packet, WorkRole };

/** Everything the launcher needs to start one headless Claude Code session. */
export interface LaunchSpec {
  /** The executable to start: `claude` or `codex`. */
  command: string;
  /**
   * Claude Code: `-p <prompt> --model <m> --output-format json --permission-mode dontAsk --settings <file>`.
   * Codex: `exec -m <m> -s workspace-write -C <worktree> --json --ephemeral --add-dir <result dir> --add-dir <git dir> --add-dir <common git dir> <prompt>`.
   */
  args: string[];
  /** The per-spec worktree, `.factory/worktrees/SPEC-NNN`. */
  cwd: string;
  /** The complete child environment. It never holds the ingest key. */
  env: Record<string, string>;
  /** Maximum session duration in milliseconds. */
  timeoutMs: number;
}

/** What the launcher reports about a finished (or failed) session. */
export interface LaunchOutcome {
  /** Exit code of the child, or null when it was killed or never started. */
  exitCode: number | null;
  /** Captured standard output (Claude Code's JSON document, or Codex's JSONL events). */
  stdout: string;
  /** Captured standard error. */
  stderr: string;
  /** True when the session exceeded `timeoutMs` and the whole process tree was killed. */
  timedOut: boolean;
  /** Set when the process could not be started, for example `ENOENT` for a missing binary. */
  spawnError?: string;
}

/**
 * Starts one session and resolves with its outcome. It must not reject. Tests inject a fake so
 * that no real Claude Code session ever starts.
 */
export type Launcher = (spec: LaunchSpec) => Promise<LaunchOutcome>;

/** Options of {@link runCommand}. */
export interface RunOptions {
  /** Factory checkout whose models.yaml decides the assignment model (default: the run root). */
  modelsRoot?: string;
  /** The launcher. Defaults to {@link defaultLauncher}, which spawns `claude` or `codex` detached. */
  launcher?: Launcher;
  /** The environment the run reads (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Clock used for the record timestamps. */
  now?: () => Date;
  /**
   * Posts the Codex trace span. Defaults to {@link defaultExporter} (an HTTP POST). It may reject;
   * the run then only prints a warning. Never called for Claude Code runs or when telemetry is off.
   */
  exporter?: TraceExporter;
  /** Source of the 4 hex characters of a run record name. Defaults to random bytes; tests inject it. */
  suffix?: () => string;
  /** Receives the estimated-spend warning at the budget check. Defaults to stderr. */
  warn?: (text: string) => void;
}

/** One OTLP/HTTP request: URL, headers (including the bearer header) and JSON body. */
export interface TraceRequest {
  /** `<LANGWATCH_OTEL_ENDPOINT>/v1/traces`. */
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * Sends one trace request and resolves when the collector accepted it. It must reject on any
 * failure. Tests inject a fake so that nothing leaves the machine.
 */
export type TraceExporter = (request: TraceRequest) => Promise<void>;

/** The facts of one finished session that become the exported span. */
export interface TraceSpan {
  spec: string;
  role: string;
  tool: string;
  model: string;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  exitStatus: number | null;
  outcome: 'ok' | 'failed';
  /** The role skill version, exported as `factory.skill_version`. */
  skillVersion: string;
  /** ISO 8601 timestamps. */
  startedAt: string;
  endedAt: string;
}

/** Claude Code settings JSON generated per run. */
export interface ClaudeSettings {
  /** OS-level sandbox that enforces the permission rules for every spawned command. */
  sandbox: {
    enabled: true;
    failIfUnavailable: true;
    allowUnsandboxedCommands: false;
    autoAllowBashIfSandboxed: true;
    network: { allowedDomains: string[] };
  };
  permissions: { allow: string[]; deny: string[] };
  /** Command that prints the OTLP headers, present only when telemetry is on. */
  otelHeadersHelper?: string;
}

/**
 * The record written to `.factory/runs/SPEC-NNN/<tip>-<start UTC as YYYYMMDDTHHMMSSZ>-<4 hex>-<role>.json`.
 * Every run writes its own file and never overwrites one, so spend counts every session.
 */
export interface RunRecord {
  schema: 'run-record.v1';
  spec: string;
  role: WorkRole;
  /** The tool that ran: `claude` (rail claude) or `codex` (rail openai). */
  tool: 'claude' | 'codex';
  model: string;
  tip: string;
  started_at: string;
  ended_at: string;
  /** Child exit code, or null when killed or never started. */
  exit_status: number | null;
  /** `ok` only when the session ended cleanly and a valid result exists. */
  outcome: 'ok' | 'failed';
  /** The specific diagnostic when `outcome` is `failed`. */
  failure: string | null;
  /** Failed runs only: last 4000 characters of the child's stderr, redacted; omitted when empty. */
  stderr_tail?: string;
  /** Claude Code `session_id`, or the Codex `thread_id` of `thread.started`. */
  session_id: string | null;
  /** Input tokens (for Codex, including the cached ones). */
  input_tokens: number | null;
  /** Cached input tokens: Claude Code `cache_read_input_tokens`, Codex `cached_input_tokens`. */
  cached_input_tokens: number | null;
  output_tokens: number | null;
  /**
   * Cost in USD. Claude Code reports it; for Codex it is computed from `factory.yaml`
   * `prices.<model>`, or null without a price (SPEC-015 counts it as unmeasured).
   */
  cost_usd: number | null;
  /** Codex only: text of the last `agent_message`, cut to 2000 characters; null otherwise or when absent. */
  last_message: string | null;
  /**
   * Paths changed in the worktree since the session started (committed or not, untracked
   * included, gitignored excluded) that match no packet `writes` glob. Non-empty fails the run.
   */
  write_violations: string[];
  /** The role skill the session received; sha256 is the hash of the exact skill bytes. */
  skill: { name: string; version: string; sha256: string };
  /** True when `LANGWATCH_OTEL_ENDPOINT` was set, so the session was traced. */
  telemetry: boolean;
  result_exists: boolean;
  /** The result file validates against `result.v1`. */
  result_valid: boolean;
}

/** Outcome of {@link runCommand}: the record, the exit code and the stderr diagnostic (failure, budget note and warnings). */
export interface RunOutcome {
  data: RunRecord;
  exitCode: 0 | 1;
  diagnostic?: string | undefined;
  /** Warnings that do not change the outcome, such as a failed trace export. Also in `diagnostic`. */
  warnings: string[];
  /** True when this run recorded a `blocked` ledger event because the cost ceiling was reached. */
  blocked: boolean;
}
