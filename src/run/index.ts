import { randomBytes } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  blockForBudget,
  budgetReport,
  costUsd,
  estimatedWarning,
  exhausted,
  exhaustedMessage,
  readPrices,
} from '../budget/index.ts';
import { checkpointPath } from '../checkpoint/index.ts';
import { type SchemaSet, validateText } from '../contracts/index.ts';
import { LedgerError } from '../ledger/index.ts';
import { loadSkill } from '../skills/index.ts';
import { checkPacket, loadPacket, packetPath, reissue } from '../workflow/assignment.ts';
import { requireApprovedScope, snapshot } from '../workflow/index.ts';
import { armed, exists, read, readSpec } from '../workflow/repository.ts';
import { buildCodexArgs, parseCodexStream } from './codex.ts';
import { buildTraceRequest, defaultExporter } from './export.ts';
import { guardFile } from './guard.ts';
import { defaultLauncher } from './launcher.ts';
import { acquireSpecLock } from './lock.ts';
import { buildArgs, buildPrompt, buildSettings } from './settings.ts';
import { tailField } from './stderr.ts';
import {
  bearerHeaders,
  childEnvironment,
  ENDPOINT_VAR,
  endpointFromEnvironment,
  KEY_FILE_VAR,
  keyFilePath,
} from './telemetry.ts';
import type {
  LaunchOutcome,
  LaunchSpec,
  RunOptions,
  RunOutcome,
  RunRecord,
  TraceExporter,
  WorkRole,
} from './types.ts';
import {
  changedFactory,
  changedSince,
  gitDirs,
  headOf,
  isSpecWorktree,
  prepareWorktree,
  snapshotFactory,
  snapshotIgnored,
  snapshotLinked,
} from './worktree.ts';

export { buildCodexArgs, parseCodexStream } from './codex.ts';
export { buildTraceRequest, defaultExporter } from './export.ts';
export { createLauncher, defaultLauncher } from './launcher.ts';
export { buildArgs, buildPrompt, buildSettings } from './settings.ts';
export { bearerHeaders, childEnvironment, endpointFromEnvironment } from './telemetry.ts';
export type * from './types.ts';

const ROLES: string[] = ['implementer', 'validator', 'pr-reviewer'];
const USAGE =
  'usage: factory run <implementer|validator|pr-reviewer> SPEC-NNN --tool <claude|codex> [--timeout-minutes N] [--pr N (pr-reviewer only)]';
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
      (name !== '--tool' && name !== '--timeout-minutes' && name !== '--pr') ||
      values.has(name) ||
      !value ||
      value.startsWith('--')
    )
      throw usage(`invalid option: ${name ?? ''}`);
    values.set(name, value);
  }
  const tool = values.get('--tool');
  if (!tool) throw usage('missing --tool');
  if (tool !== 'claude' && tool !== 'codex') throw usage(`unsupported tool: ${tool}`);
  const minutes = values.get('--timeout-minutes');
  if ((minutes !== undefined && !/^[1-9]\d*$/.test(minutes)) || Number(minutes) > 1440)
    throw usage('--timeout-minutes must be an integer from 1 to 1440');
  const pr = values.get('--pr');
  if (pr !== undefined && role !== 'pr-reviewer') throw usage('--pr applies only to pr-reviewer');
  if (pr !== undefined && !/^[1-9]\d{0,9}$/.test(pr))
    throw usage('--pr must be a positive integer');
  return {
    role: role as WorkRole,
    id,
    pr: pr === undefined ? undefined : Number(pr),
    tool: tool as 'claude' | 'codex',
    minutes: minutes === undefined ? 60 : Number(minutes),
  };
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
 * Why a present result file is not usable for the assignment, or null when it is. A schema failure
 * lists the schema errors; otherwise it names which of spec, role, model or head_sha mismatches.
 */
export function resultProblem(
  schemas: SchemaSet,
  file: string,
  expected: { spec: string; role: string; model: string; head: string },
): string | null {
  let text: string;
  try {
    text = read(file);
  } catch (error) {
    return `result file cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
  const errors = validateText(schemas, file, text);
  if (errors.length > 0) return `result does not validate against result.v1: ${errors.join('; ')}`;
  const doc = JSON.parse(text) as Record<string, unknown>;
  const bad = (['spec', 'role', 'model', 'head_sha'] as const)
    .filter((key) => doc[key] !== (key === 'head_sha' ? expected.head : expected[key]))
    .map((key) =>
      key === 'head_sha'
        ? `head_sha ${String(doc.head_sha)} is not the current HEAD ${expected.head}`
        : `${key} ${String(doc[key])} is not the assigned ${expected[key]}`,
    );
  return bad.length > 0 ? `result does not match the assignment: ${bad.join('; ')}` : null;
}

/** Posts the span of a Codex run. Returns a warning text on any failure, never throws. */
async function exportTrace(
  endpoint: string,
  keyFile: string,
  exporter: TraceExporter,
  record: RunRecord,
): Promise<string | null> {
  let key = '';
  try {
    key = readFileSync(keyFile, 'utf8').trim();
    const headers = bearerHeaders(key);
    if (headers === null) return 'warning: trace not exported: ingest key file is empty or invalid';
    await exporter(
      buildTraceRequest(endpoint, headers, {
        spec: record.spec,
        role: record.role,
        tool: record.tool,
        model: record.model,
        skillVersion: record.skill.version,
        inputTokens: record.input_tokens,
        cachedInputTokens: record.cached_input_tokens,
        outputTokens: record.output_tokens,
        costUsd: record.cost_usd,
        exitStatus: record.exit_status,
        outcome: record.outcome,
        startedAt: record.started_at,
        endedAt: record.ended_at,
      }),
    );
    return null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown error';
    const safe = key === '' ? reason : reason.replaceAll(key, '[redacted]');
    return `warning: trace not exported: ${safe}`;
  }
}

const RECORD_ATTEMPTS = 8;

/**
 * Writes the run record without ever overwriting one. On EEXIST it retries with a fresh random
 * suffix; after {@link RECORD_ATTEMPTS} attempts it fails loudly with the record in the message,
 * so the cost is never dropped.
 */
function writeRecord(
  runs: string,
  first: string,
  named: (suffix: string) => string,
  suffix: () => string,
  record: RunRecord,
): void {
  const text = `${JSON.stringify(record, null, 2)}\n`;
  let base = first;
  for (let attempt = 1; ; attempt++) {
    const file = join(runs, `${base}.json`);
    writeFileSync(`${file}.tmp`, text);
    try {
      linkSync(`${file}.tmp`, file);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (attempt >= RECORD_ATTEMPTS)
        throw new LedgerError(
          `cannot write the run record: ${RECORD_ATTEMPTS} names already exist in ${runs}; the record was:\n${text}`,
          1,
        );
      base = named(suffix());
    } finally {
      rmSync(`${file}.tmp`, { force: true });
    }
  }
}

/**
 * Runs `factory run <role> SPEC-NNN --tool <claude|codex> [--timeout-minutes N]`. Refusals and usage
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
  const { role, id, tool, minutes, pr } = parseArgs(args);
  const codex = tool === 'codex';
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
    checkPacket(packet, reissue(root, schemas, spec, state.last, tip, packet, options.modelsRoot));
  } catch (error) {
    if (error instanceof LedgerError) throw new LedgerError(error.message, 1);
    throw error;
  }
  if (packet.role !== role)
    throw new LedgerError(`role ${role} does not match the assigned role ${packet.role}`);
  let skill: ReturnType<typeof loadSkill>;
  try {
    skill = loadSkill(join(root, 'skills'), role);
  } catch (error) {
    throw new LedgerError((error as Error).message, 1);
  }
  const rail = codex ? 'openai' : 'claude';
  if (packet.rail !== rail) throw new LedgerError(`assignment rail is ${packet.rail}, not ${rail}`);
  const prices = codex ? readPrices(root) : {};

  const release = acquireSpecLock(root, id, now);
  try {
    const before = budgetReport(root, schemas, id, state.events);
    const estimate = estimatedWarning(before);
    if (estimate) (options.warn ?? console.error)(estimate);
    if (exhausted(before)) throw new LedgerError(exhaustedMessage(before));

    // Inside the spec checkout of `factory drive` the root is the session directory.
    const inRoot = isSpecWorktree(root, id);
    const ledgerFile = join(root, 'docs/ledger', `${id}.jsonl`);
    const ledgerGuard = guardFile(ledgerFile, inRoot);
    const checkpointGuard = guardFile(join(root, checkpointPath(id)), inRoot);
    const worktree = (() => {
      if (inRoot) return root;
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
    const suffix = options.suffix ?? (() => randomBytes(2).toString('hex'));
    const named = (hex: string) => `${tip}-${stamp}-${hex}-${role}`;
    const base = named(suffix());
    const prompt = buildPrompt(packet, resultFile, skill.body, pr);
    const headBefore = headOf(worktree);
    const ignoredBefore = snapshotIgnored(worktree);
    let spec: LaunchSpec;
    if (codex) {
      // Codex has no settings file or headers helper: it gets no telemetry and no key file.
      const clean = childEnvironment(env, null, {
        spec: id,
        role,
        tool,
        model: packet.model,
        skillVersion: skill.version,
      });
      delete clean[KEY_FILE_VAR];
      const dirs = gitDirs(worktree);
      if (dirs === null)
        throw new LedgerError(`cannot resolve the git dirs of the worktree ${worktree}`, 1);
      spec = {
        command: 'codex',
        args: buildCodexArgs(packet, prompt, worktree, dirname(resultFile), [
          dirs.gitDir,
          dirs.commonDir,
        ]),
        cwd: worktree,
        env: clean,
        timeoutMs: minutes * 60_000,
      };
    } else {
      const settingsFile = join(runs, `${base}.settings.json`);
      const helper =
        telemetry.endpoint === null
          ? null
          : `${shellQuote(process.execPath)} ${shellQuote(helperScript)}`;
      writeFileSync(
        settingsFile,
        `${JSON.stringify(buildSettings(packet, resultFile, helper), null, 2)}\n`,
      );
      spec = {
        command: 'claude',
        args: buildArgs(packet, prompt, settingsFile),
        cwd: worktree,
        env: childEnvironment(env, telemetry.endpoint, {
          spec: id,
          role,
          tool,
          model: packet.model,
          skillVersion: skill.version,
        }),
        timeoutMs: minutes * 60_000,
      };
    }

    const factoryBefore = inRoot ? snapshotFactory(root) : null;
    const linkedBefore = inRoot ? snapshotLinked(root) : null;
    let launchError: unknown;
    let outcome: LaunchOutcome = { exitCode: null, stdout: '', stderr: '', timedOut: false };
    try {
      outcome = await launcher(spec);
    } catch (error) {
      launchError = error;
    }
    const endedAt = now();

    // In the spec checkout the session shares the factory files: put the ledger back and flag any
    // change to `.factory/` other than the result file, whatever the way the session ended.
    const ledgerChanged = ledgerGuard.restore();
    const checkpointChanged = checkpointGuard.restore();
    const factoryViolations =
      factoryBefore === null
        ? []
        : changedFactory(factoryBefore, snapshotFactory(root)).filter(
            (path) => path !== packet.result_path,
          );
    const linkedViolations =
      linkedBefore === null ? [] : changedFactory(linkedBefore, snapshotLinked(root) ?? new Map());

    let violations: string[] = [];
    let listingFailed = false;
    if (!outcome.spawnError) {
      const changed =
        headBefore === null || ignoredBefore === null
          ? null
          : changedSince(worktree, headBefore, ignoredBefore);
      if (changed === null) listingFailed = true;
      else
        violations = changed.filter(
          (path) =>
            !(inRoot && (path.startsWith('.factory/') || path === `docs/ledger/${id}.jsonl`)) &&
            !(inRoot && path === checkpointPath(id) && !checkpointChanged) &&
            !packet.writes.some((glob) => matchesGlob(path, glob)),
        );
    }
    violations = [...new Set([...violations, ...factoryViolations, ...linkedViolations])].sort();
    const result = resultState(schemas, resultFile);
    const problem = !result.exists
      ? null
      : resultProblem(schemas, resultFile, {
          spec: id,
          role,
          model: packet.model,
          head: headOf(worktree) ?? '',
        });
    // Tampering or an invalid result: it never stays resumable. It moves to `.factory/quarantine`.
    if (
      (violations.length > 0 || ledgerChanged || checkpointChanged || problem !== null) &&
      existsSync(resultFile)
    ) {
      const quarantine = join(root, '.factory/quarantine', id);
      mkdirSync(quarantine, { recursive: true });
      renameSync(resultFile, join(quarantine, `${base}.json`));
    }
    if (launchError !== undefined) {
      if (problem !== null) {
        const note = `${problem}; the result was quarantined`;
        if (launchError instanceof Error) launchError.message = `${launchError.message}; ${note}`;
        else throw new Error(`${String(launchError)}; ${note}`);
      }
      throw launchError;
    }
    const doc = codex ? undefined : claudeDocument(outcome.stdout);
    const usage = (doc?.usage ?? {}) as Record<string, unknown>;
    const stream = codex ? parseCodexStream(outcome.stdout) : undefined;
    const inputTokens = stream ? stream.inputTokens : count(usage.input_tokens);
    const outputTokens = stream ? stream.outputTokens : count(usage.output_tokens);
    const cachedTokens = stream ? stream.cachedInputTokens : count(usage.cache_read_input_tokens);
    let failure: string | null = null;
    if (ledgerChanged)
      failure = `the session changed the ledger docs/ledger/${id}.jsonl; ${ledgerGuard.had ? 'the original bytes were restored' : 'the file it created was removed'}`;
    else if (checkpointChanged)
      failure = `the session changed the checkpoint ${checkpointPath(id)}; ${checkpointGuard.had ? 'the original bytes were restored' : 'the file it created was removed'}`;
    else if (outcome.spawnError)
      failure =
        outcome.spawnError === 'ENOENT'
          ? `${tool} binary not found`
          : `cannot start ${tool} (${outcome.spawnError})`;
    else if (outcome.timedOut) failure = `session exceeded ${minutes} minutes and was stopped`;
    else if (outcome.exitCode !== 0) failure = `${tool} exited with status ${outcome.exitCode}`;
    else if (listingFailed) failure = 'cannot list the changes in the worktree';
    else if (violations.length > 0)
      failure = `changes outside the packet writes: ${violations.join(', ')}`;
    else if (stream && !stream.completed) failure = 'codex output has no turn.completed event';
    else if (!stream && !doc) failure = 'unparsable claude output';
    else if (doc?.is_error === true) failure = 'claude reported an error';
    else if (!result.exists) failure = 'no result file for the assignment';
    else if (problem !== null) failure = problem;

    const record: RunRecord = {
      schema: 'run-record.v1',
      spec: id,
      role,
      tool,
      model: packet.model,
      tip,
      started_at: startedAt.toISOString(),
      ended_at: endedAt.toISOString(),
      exit_status: outcome.exitCode,
      outcome: failure === null ? 'ok' : 'failed',
      failure,
      ...tailField(failure, outcome, { ...env, ...spec.env }),
      session_id: stream
        ? stream.threadId
        : typeof doc?.session_id === 'string'
          ? doc.session_id
          : null,
      input_tokens: inputTokens,
      cached_input_tokens: cachedTokens,
      output_tokens: outputTokens,
      cost_usd: stream
        ? costUsd(prices[packet.model], inputTokens, cachedTokens, outputTokens)
        : count(doc?.total_cost_usd),
      last_message: stream?.lastMessage?.slice(0, 2000) ?? null,
      write_violations: violations,
      skill: { name: skill.name, version: skill.version, sha256: skill.sha256 },
      telemetry: telemetry.endpoint !== null,
      result_exists: result.exists,
      result_valid: result.valid,
    };
    writeRecord(runs, base, named, suffix, record);
    const warnings: string[] = [];
    if (codex && telemetry.endpoint !== null) {
      const warning = await exportTrace(
        telemetry.endpoint,
        keyFilePath(env),
        options.exporter ?? defaultExporter,
        record,
      );
      if (warning !== null) warnings.push(warning);
    }
    const warned = (text?: string) => [text, ...warnings].filter(Boolean).join('\n') || undefined;
    const after = budgetReport(root, schemas, id, state.events);
    if (exhausted(after)) {
      blockForBudget(root, id, state.last.issue, tip, after);
      const note = `${exhaustedMessage(after)}; the spec is blocked until factory raise`;
      return {
        data: record,
        exitCode: 1,
        blocked: true,
        warnings,
        diagnostic: warned(failure === null ? note : `${id} ${role}: ${failure}\n${note}`),
      };
    }
    return failure === null
      ? { data: record, exitCode: 0, blocked: false, warnings, diagnostic: warned() }
      : {
          data: record,
          exitCode: 1,
          blocked: false,
          warnings,
          diagnostic: warned(`${id} ${role}: ${failure}`),
        };
  } finally {
    release();
  }
}
