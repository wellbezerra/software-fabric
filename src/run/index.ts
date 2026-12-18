import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockForBudget, budgetReport, exhausted, exhaustedMessage } from '../budget/index.ts';
import { type SchemaSet, validateText } from '../contracts/index.ts';
import { LedgerError } from '../ledger/index.ts';
import { checkPacket, loadPacket, makePacket, packetPath } from '../workflow/assignment.ts';
import { requireApprovedScope, snapshot } from '../workflow/index.ts';
import { armed, exists, read, readSpec } from '../workflow/repository.ts';
import { defaultLauncher } from './launcher.ts';
import { buildArgs, buildPrompt, buildSettings } from './settings.ts';
import { childEnvironment, ENDPOINT_VAR, endpointFromEnvironment } from './telemetry.ts';
import type { LaunchOutcome, RunOptions, RunOutcome, RunRecord, WorkRole } from './types.ts';
import { prepareWorktree } from './worktree.ts';

export { createLauncher, defaultLauncher } from './launcher.ts';
export { buildArgs, buildPrompt, buildSettings } from './settings.ts';
export { bearerHeaders, childEnvironment, endpointFromEnvironment } from './telemetry.ts';
export type * from './types.ts';

const ROLES: string[] = ['implementer', 'validator', 'pr-reviewer'];
const USAGE =
  'usage: factory run <implementer|validator|pr-reviewer> SPEC-NNN --tool claude [--timeout-minutes N]';
const helperScript = fileURLToPath(new URL('../../scripts/otel-headers.ts', import.meta.url));

/** Single-quotes a path for a POSIX shell, escaping embedded single quotes. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function usage(message: string): LedgerError {
  return new LedgerError(`${message}\n${USAGE}`, 2);
}

function parseArgs(args: string[]) {
  const [role, id, ...rest] = args;
  if (!role || !ROLES.includes(role)) throw usage(`unknown role: ${role ?? '(missing)'}`);
  if (!id || !/^SPEC-\d{3}$/.test(id)) throw usage('expected SPEC-NNN');
  const values = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    const value = rest[i + 1];
    if (
      (name !== '--tool' && name !== '--timeout-minutes') ||
      values.has(name) ||
      !value ||
      value.startsWith('--')
    )
      throw usage(`invalid option: ${name ?? ''}`);
    values.set(name, value);
  }
  const tool = values.get('--tool');
  if (!tool) throw usage('missing --tool');
  if (tool === 'codex') throw usage('--tool codex is unsupported until SPEC-016');
  if (tool !== 'claude') throw usage(`unsupported tool: ${tool}`);
  const minutes = values.get('--timeout-minutes');
  if ((minutes !== undefined && !/^[1-9]\d*$/.test(minutes)) || Number(minutes) > 1440)
    throw usage('--timeout-minutes must be an integer from 1 to 1440');
  return { role: role as WorkRole, id, minutes: minutes === undefined ? 60 : Number(minutes) };
}

function claudeDocument(stdout: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(stdout);
    const found = Array.isArray(value)
      ? value.findLast((item) => (item as { type?: string })?.type === 'result')
      : value;
    return found && typeof found === 'object' ? (found as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function resultState(schemas: SchemaSet, file: string) {
  if (!exists(file)) return { exists: false, valid: false };
  try {
    return { exists: true, valid: validateText(schemas, file, read(file)).length === 0 };
  } catch {
    return { exists: true, valid: false };
  }
}

/**
 * Runs `factory run <role> SPEC-NNN --tool claude [--timeout-minutes N]`. Refusals and usage
 * errors throw {@link LedgerError} (exit 1 and 2) before any session. After a session it always
 * writes the run record and returns it with the exit code: 0 only for a clean session with a
 * valid result. It never writes the ledger and never submits.
 */
export async function runCommand(
  root: string,
  schemas: SchemaSet,
  args: string[],
  options: RunOptions = {},
): Promise<RunOutcome> {
  const { role, id, minutes } = parseArgs(args);
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const launcher = options.launcher ?? defaultLauncher;
  const telemetry = endpointFromEnvironment(env[ENDPOINT_VAR]);
  if (telemetry.issues.length > 0) throw new LedgerError(telemetry.issues.join('\n'));

  let packet: ReturnType<typeof loadPacket>;
  let tip: string;
  let state: ReturnType<typeof snapshot>;
  try {
    if (!armed(root)) throw new LedgerError('factory is disarmed');
    const spec = readSpec(root, schemas, id);
    state = snapshot(root, id);
    tip = state.tip;
    requireApprovedScope(state.events, spec.digest);
    packet = loadPacket(schemas, packetPath(root, id, tip));
    checkPacket(
      packet,
      makePacket(root, schemas, spec, state.last, tip, packet.base_sha, packet.rail),
    );
  } catch (error) {
    if (error instanceof LedgerError) throw new LedgerError(error.message, 1);
    throw error;
  }
  if (packet.role !== role)
    throw new LedgerError(`role ${role} does not match the assigned role ${packet.role}`);
  if (packet.rail !== 'claude')
    throw new LedgerError(`assignment rail is ${packet.rail}, not claude`);

  const before = budgetReport(root, schemas, id, state.events);
  if (exhausted(before)) throw new LedgerError(exhaustedMessage(before));

  const worktree = (() => {
    try {
      return prepareWorktree(root, id, packet.base_sha);
    } catch (error) {
      if (error instanceof LedgerError) throw new LedgerError(error.message, 1);
      throw error;
    }
  })();
  const runs = join(root, '.factory/runs', id);
  mkdirSync(runs, { recursive: true });
  const resultFile = join(root, packet.result_path);
  const startedAt = now();
  const stamp = startedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const base = `${tip}-${stamp}-${randomBytes(2).toString('hex')}-${role}`;
  const settingsFile = join(runs, `${base}.settings.json`);
  const helper =
    telemetry.endpoint === null
      ? null
      : `${shellQuote(process.execPath)} ${shellQuote(helperScript)}`;
  writeFileSync(
    settingsFile,
    `${JSON.stringify(buildSettings(packet, resultFile, helper), null, 2)}\n`,
  );

  const outcome: LaunchOutcome = await launcher({
    command: 'claude',
    args: buildArgs(packet, buildPrompt(packet, resultFile), settingsFile),
    cwd: worktree,
    env: childEnvironment(env, telemetry.endpoint, {
      spec: id,
      role,
      tool: 'claude',
      model: packet.model,
    }),
    timeoutMs: minutes * 60_000,
  });
  const endedAt = now();

  const doc = claudeDocument(outcome.stdout);
  const usage = (doc?.usage ?? {}) as Record<string, unknown>;
  const result = resultState(schemas, resultFile);
  let failure: string | null = null;
  if (outcome.spawnError)
    failure =
      outcome.spawnError === 'ENOENT'
        ? 'claude binary not found'
        : `cannot start claude (${outcome.spawnError})`;
  else if (outcome.timedOut) failure = `session exceeded ${minutes} minutes and was stopped`;
  else if (outcome.exitCode !== 0) failure = `claude exited with status ${outcome.exitCode}`;
  else if (!doc) failure = 'unparsable claude output';
  else if (doc.is_error === true) failure = 'claude reported an error';
  else if (!result.exists) failure = 'no result file for the assignment';
  else if (!result.valid) failure = 'result does not validate against result.v1';

  const record: RunRecord = {
    schema: 'run-record.v1',
    spec: id,
    role,
    tool: 'claude',
    model: packet.model,
    tip,
    started_at: startedAt.toISOString(),
    ended_at: endedAt.toISOString(),
    exit_status: outcome.exitCode,
    outcome: failure === null ? 'ok' : 'failed',
    failure,
    session_id: typeof doc?.session_id === 'string' ? doc.session_id : null,
    input_tokens: count(usage.input_tokens),
    output_tokens: count(usage.output_tokens),
    cost_usd: count(doc?.total_cost_usd),
    telemetry: telemetry.endpoint !== null,
    result_exists: result.exists,
    result_valid: result.valid,
  };
  const file = join(runs, `${base}.json`);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  try {
    linkSync(`${file}.tmp`, file);
  } finally {
    rmSync(`${file}.tmp`, { force: true });
  }
  const after = budgetReport(root, schemas, id, state.events);
  if (exhausted(after)) {
    blockForBudget(root, id, state.last.issue, tip, after);
    const note = `${exhaustedMessage(after)}; the spec is blocked until factory raise`;
    return {
      data: record,
      exitCode: 1,
      blocked: true,
      diagnostic: failure === null ? note : `${id} ${role}: ${failure}\n${note}`,
    };
  }
  return failure === null
    ? { data: record, exitCode: 0, blocked: false }
    : { data: record, exitCode: 1, blocked: false, diagnostic: `${id} ${role}: ${failure}` };
}
