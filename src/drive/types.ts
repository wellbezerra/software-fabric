import type { DeliveryTransport } from '../github/index.ts';
import type { Launcher, TraceExporter } from '../run/types.ts';
import type { Recovery, WorkRole } from '../workflow/assignment.ts';

export type Rail = 'claude' | 'openai';

/** The one JSON line a drive step prints on stdout. */
export interface StepLine {
  spec: string;
  /** `implementer`, `validator`, `pr-reviewer`, `publish`, `merge`, `update`, or a terminal report. */
  step: string;
  /** The assigned role, or `orchestrator` for publish and merge; null on a terminal report. */
  role: string | null;
  /** `claude` or `codex` for a session, `factory` for publish and merge; null on a terminal report. */
  tool: string | null;
  state_before: string;
  state_after: string;
  exit_code: 0 | 1;
  /** True when a saved valid result was submitted without a new session. */
  resumed?: true;
  /** The reason of a failed step. */
  failure?: string;
}

export interface DriveOptions {
  launcher?: Launcher;
  exporter?: TraceExporter;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** GitHub transport for publish and merge; defaults to the real one. */
  transport?: DeliveryTransport;
  token?: string | undefined;
  /** Project sync after a ledger change; returns 0 on success. */
  sync?: (root: string, id: string, token?: string) => Promise<number>;
  /** Receives each step line, including the newline. Defaults to stdout. */
  stdout?: (text: string) => void;
  /** Receives diagnostics. Defaults to stderr. */
  stderr?: (text: string) => void;
  /** Step limit of one invocation. Defaults to {@link MAX_STEPS}. */
  maxSteps?: number;
}

export interface DriveOutcome {
  exitCode: 0 | 1;
  steps: StepLine[];
}

export interface DriveArgs {
  id: string;
  rails: Map<WorkRole, Rail>;
  /** The recovery class chosen by the owner of the run; never inferred. */
  recover?: Recovery;
  /** The owner chose the rail's large model for the test recovery step. */
  escalate?: boolean;
}

/** Steps one invocation may start. */
export const MAX_STEPS = 20;
/** A validation round with this number or higher does not start. */
export const MAX_ROUND = 3;
