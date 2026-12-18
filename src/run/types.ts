import type { Packet, WorkRole } from '../workflow/assignment.ts';

export type { Packet, WorkRole };

/** Everything the launcher needs to start one headless Claude Code session. */
export interface LaunchSpec {
  /** The executable to start. Always `claude` for the default launcher. */
  command: string;
  /** Arguments: `-p <prompt> --model <m> --output-format json --permission-mode dontAsk --settings <file>`. */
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
  /** Captured standard output (Claude Code's JSON document). */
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
  /** The launcher. Defaults to {@link defaultLauncher}, which spawns `claude` detached. */
  launcher?: Launcher;
  /** The environment the run reads (default `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Clock used for the record timestamps. */
  now?: () => Date;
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
  tool: 'claude';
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
  session_id: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  /** Cost in USD as reported by Claude Code. */
  cost_usd: number | null;
  telemetry: boolean;
  result_exists: boolean;
  /** The result file validates against `result.v1`. */
  result_valid: boolean;
}

/** Outcome of {@link runCommand}: the record, the exit code and the stderr diagnostic. */
export interface RunOutcome {
  data: RunRecord;
  exitCode: 0 | 1;
  diagnostic?: string;
  /** True when this run recorded a `blocked` ledger event because the cost ceiling was reached. */
  blocked?: boolean;
}
