import type { Packet } from './types.ts';

/**
 * Builds the `codex exec` arguments: the packet model, the `workspace-write` sandbox, the
 * worktree, JSON events and no session file. `resultDir` is the only extra writable directory.
 * It never passes a bypass, full-access, cloud or remote flag, and no credentials.
 */
export function buildCodexArgs(
  packet: Packet,
  prompt: string,
  worktree: string,
  resultDir: string,
): string[] {
  return [
    'exec',
    '-m',
    packet.model,
    '-s',
    'workspace-write',
    '-C',
    worktree,
    '--json',
    '--ephemeral',
    '--add-dir',
    resultDir,
    prompt,
  ];
}

/** What {@link parseCodexStream} reads from the Codex JSONL event stream. */
export interface CodexStream {
  /** `thread_id` of the `thread.started` event, or null. */
  threadId: string | null;
  /** True when at least one `turn.completed` event arrived. */
  completed: boolean;
  /** Token counts of the last `turn.completed`; null when absent or not numeric. */
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Parses Codex `--json` stdout line by line; lines that are not JSON objects are ignored. */
export function parseCodexStream(stdout: string): CodexStream {
  const out: CodexStream = {
    threadId: null,
    completed: false,
    inputTokens: null,
    cachedInputTokens: null,
    outputTokens: null,
  };
  for (const line of stdout.split('\n')) {
    let event: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(line);
      if (value === null || typeof value !== 'object') continue;
      event = value as Record<string, unknown>;
    } catch {
      continue;
    }
    if (event.type === 'thread.started' && typeof event.thread_id === 'string')
      out.threadId = event.thread_id;
    else if (event.type === 'turn.completed') {
      const usage = (event.usage ?? {}) as Record<string, unknown>;
      out.completed = true;
      out.inputTokens = count(usage.input_tokens);
      out.cachedInputTokens = count(usage.cached_input_tokens);
      out.outputTokens = count(usage.output_tokens);
    }
  }
  return out;
}
