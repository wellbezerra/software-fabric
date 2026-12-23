import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { checkpointPath } from '../checkpoint/index.ts';
import type { SchemaSet } from '../contracts/index.ts';
import { head } from '../ledger/git.ts';
import { activeUpdate, LedgerError, transition } from '../ledger/index.ts';
import { resultProblem, runCommand } from '../run/index.ts';
import { lastLine } from '../run/stderr.ts';
import { loadPacket, type Packet, packetPath } from '../workflow/assignment.ts';
import { deliveryCommand } from '../workflow/delivery.ts';
import { requireApprovedScope, snapshot, workflow } from '../workflow/index.ts';
import { syncAfterTransition } from '../workflow/project.ts';
import { armed, exists, readSpec } from '../workflow/repository.ts';
import { settleUpdate } from '../workflow/update.ts';
import { ensureSpecCheckout } from './checkout.ts';
import { blockedMessage, parseDriveArgs, planStep } from './plan.ts';
import {
  type DriveOptions,
  type DriveOutcome,
  MAX_ROUND,
  MAX_STEPS,
  type StepLine,
} from './types.ts';
import { developConflict } from './update.ts';

export { ensureSpecCheckout, specBranch } from './checkout.ts';
export { blockedMessage, parseDriveArgs, planStep } from './plan.ts';
export type * from './types.ts';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The saved result of the current assignment when it is valid for the current tip: it validates
 * against result.v1, names the assigned spec, role and model, and was written at the HEAD of the
 * spec checkout. Returns the packet, or null when a new session is needed.
 */
function savedResult(root: string, schemas: SchemaSet, id: string): Packet | null {
  const { tip } = snapshot(root, id);
  const path = packetPath(root, id, tip);
  if (!exists(path)) return null;
  const packet = loadPacket(schemas, path);
  const file = join(root, packet.result_path);
  if (!exists(file)) return null;
  const problem = resultProblem(schemas, file, {
    spec: id,
    role: packet.role,
    model: packet.model,
    head: head(root),
  });
  if (problem !== null)
    throw new LedgerError(
      `${packet.result_path} is not usable for ${id}: ${problem}; it was not submitted; remove it and rerun drive to start a new session`,
    );
  return packet;
}

/**
 * Refuses to submit a saved result when the spec checkout is dirty: any tracked change or untracked
 * file other than the ledger and its generated checkpoint. Gitignored files (`.factory/`, dependencies) do not count.
 */
function refuseDirtyResume(root: string, id: string): void {
  const refuse = (why: string): never => {
    throw new LedgerError(`${why}; refusing to submit the saved result`);
  };
  const status = spawnSync(
    'git',
    ['--no-replace-objects', 'status', '--porcelain', '--untracked-files=all'],
    { cwd: root, encoding: 'utf8' },
  );
  if (status.status !== 0) refuse('cannot list the spec checkout changes');
  const ledger = `docs/ledger/${id}.jsonl`;
  const dirty = status.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3))
    .filter((path) => path !== ledger && path !== checkpointPath(id));
  if (dirty.length > 0)
    refuse(`the spec checkout has uncommitted or untracked changes: ${dirty.join(', ')}`);
}

/**
 * Runs `factory drive SPEC-NNN [--rail <role>=<rail>]...`: assignment, headless session and
 * submission, then publish and merge, until the spec is merged into develop or a stop. It never
 * approves, raises a budget, merges into main or writes the main checkout. Usage errors throw a
 * {@link LedgerError} with exit code 2; every other refusal or stop is returned as exit code 1.
 */
export async function driveCommand(
  root: string,
  schemas: SchemaSet,
  args: string[],
  options: DriveOptions = {},
): Promise<DriveOutcome> {
  const { id, rails, recover, escalate } = parseDriveArgs(args);
  const out = options.stdout ?? ((text: string) => void process.stdout.write(text));
  const err = options.stderr ?? ((text: string) => void console.error(text));
  const sync =
    options.sync ??
    ((dir: string, spec: string, token?: string) => syncAfterTransition(dir, schemas, spec, token));
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const steps: StepLine[] = [];
  const emit = (line: StepLine) => {
    steps.push(line);
    out(`${JSON.stringify(line)}\n`);
  };
  const stop = (message: string): DriveOutcome => {
    err(message);
    return { exitCode: 1, steps };
  };

  try {
    if (!armed(root)) throw new LedgerError('factory is disarmed');
    const first = snapshot(root, id).last;
    if (first.to === 'draft') {
      emit({
        spec: id,
        step: 'awaiting_owner_approval',
        role: null,
        tool: null,
        state_before: 'draft',
        state_after: 'draft',
        exit_code: 0,
      });
      err(`${id} is awaiting_owner_approval; the owner approves its scope before drive can run`);
      return { exitCode: 0, steps };
    }
    const wt = ensureSpecCheckout(root, id);
    let publishedTip: string | null = null;
    let prNumber: number | null = null;
    // --recover applies only to the block present when drive starts, never to a later one.
    let recovering = recover !== undefined && snapshot(wt, id).last.to === 'blocked';

    for (;;) {
      const { last, tip, events } = snapshot(wt, id);
      const fullRound = events.findLast((event) => event.gate === 'gate:full')?.round ?? 0;
      const before = last.to;
      let recoveryStep = false;
      let plan = planStep(
        last,
        publishedTip === tip,
        fullRound,
        last.to === 'implementing' && activeUpdate(events) !== undefined,
      );
      if (plan.kind === 'done') {
        if (steps.length === 0) {
          // A rerun re-checks the merge and retries closing the issue before reporting done.
          try {
            await deliveryCommand(wt, schemas, 'merge', [id], options.transport, options.token);
          } catch (error) {
            return stop(messageOf(error));
          }
          emit({
            spec: id,
            step: 'merged',
            role: null,
            tool: null,
            state_before: before,
            state_after: before,
            exit_code: 0,
          });
        }
        return { exitCode: 0, steps };
      }
      if (plan.kind === 'blocked' && recovering && recover && last.failure !== 'budget') {
        recovering = false;
        // Either class leads to validation round fullRound + 1; the third does not start.
        plan =
          fullRound + 1 >= MAX_ROUND
            ? {
                kind: 'stuck',
                message: `${id} is not converging: ${fullRound} validation rounds failed; recovering would lead to round ${fullRound + 1}, the third; stopping before the recovery starts`,
              }
            : { kind: 'session', role: recover === 'test' ? 'validator' : 'implementer' };
        recoveryStep = plan.kind === 'session';
      }
      if (plan.kind === 'owner-gate') return stop(`${id} is awaiting_owner_approval`);
      if (plan.kind === 'blocked' || plan.kind === 'stuck') return stop(plan.message);
      if (plan.kind === 'publish' && savedResult(wt, schemas, id))
        plan = { kind: 'session', role: 'pr-reviewer' };
      if (steps.length >= maxSteps)
        return stop(`${id} is not converging: ${maxSteps} steps ran in this invocation; stopping`);

      if (plan.kind === 'publish' || plan.kind === 'merge') {
        // A branch that conflicts with develop gets no CI: record an update before publishing.
        const spec = readSpec(wt, schemas, id);
        const update = await developConflict(wt, id, spec.text, options.transport, options.token);
        if (update) {
          transition(
            wt,
            { spec: id, issue: spec.issue, prev: tip, to: 'implementing', update },
            (digest, history) => requireApprovedScope(history, digest),
          );
          publishedTip = null;
          emit({
            spec: id,
            step: 'update',
            role: 'orchestrator',
            tool: 'factory',
            state_before: before,
            state_after: snapshot(wt, id).last.to,
            exit_code: 0,
          });
          if ((await sync(wt, id, options.token)) !== 0)
            return stop(`${id}: Project sync failed; rerun drive to continue`);
          continue;
        }
      }

      const line: StepLine = {
        spec: id,
        step: plan.kind === 'session' ? plan.role : plan.kind,
        role: plan.kind === 'session' ? plan.role : 'orchestrator',
        tool: plan.kind === 'session' ? null : 'factory',
        state_before: before,
        state_after: before,
        exit_code: 0,
      };
      let stopMessage: string | null = null;
      try {
        if (plan.kind === 'session') {
          const saved = savedResult(wt, schemas, id);
          if (saved) {
            settleUpdate(wt, saved);
            refuseDirtyResume(wt, id);
            line.tool = saved.rail === 'openai' ? 'codex' : 'claude';
            line.resumed = true;
          } else {
            const rail = rails.get(plan.role);
            const packet = workflow(
              wt,
              schemas,
              'next',
              [
                id,
                ...(recoveryStep && recover ? ['--recover', recover] : []),
                ...(recoveryStep && escalate ? ['--escalate'] : []),
                ...(rail ? ['--rail', rail] : []),
              ],
              root,
            ).data as Packet;
            const tool = packet.rail === 'openai' ? 'codex' : 'claude';
            line.tool = tool;
            const run = await runCommand(
              wt,
              schemas,
              [
                plan.role,
                id,
                '--tool',
                tool,
                ...(plan.role === 'pr-reviewer' && prNumber !== null
                  ? ['--pr', String(prNumber)]
                  : []),
              ],
              {
                modelsRoot: root,
                ...(options.launcher ? { launcher: options.launcher } : {}),
                ...(options.exporter ? { exporter: options.exporter } : {}),
                ...(options.env ? { env: options.env } : {}),
                ...(options.now ? { now: options.now } : {}),
              },
            );
            if (run.diagnostic) err(run.diagnostic);
            if (run.exitCode !== 0) {
              line.exit_code = 1;
              line.failure = run.blocked
                ? 'budget exhausted'
                : (run.data.failure ?? 'session failed') +
                  (run.data.stderr_tail ? ` (stderr: ${lastLine(run.data.stderr_tail)})` : '');
              stopMessage = `${id} ${plan.role} session failed: ${line.failure}`;
            }
          }
          if (stopMessage === null) {
            const submitted = workflow(wt, schemas, 'submit', [id], root);
            line.exit_code = submitted.exitCode === 0 ? 0 : 1;
          }
        } else if (plan.kind === 'publish') {
          const published = await deliveryCommand(
            wt,
            schemas,
            'publish',
            [id],
            options.transport,
            options.token,
          );
          prNumber = published.data.pr;
          publishedTip = tip;
        } else {
          await deliveryCommand(wt, schemas, 'merge', [id], options.transport, options.token);
        }
      } catch (error) {
        line.exit_code = 1;
        line.failure = messageOf(error);
        stopMessage = `${id} ${line.step} step refused: ${line.failure}`;
      }
      const after = snapshot(wt, id).last;
      line.state_after = after.to;
      emit(line);
      const syncExit =
        after.to !== before || after.to === 'blocked' ? await sync(wt, id, options.token) : 0;
      if (after.to === 'blocked')
        return stop(
          stopMessage === null ? blockedMessage(after) : `${stopMessage}\n${blockedMessage(after)}`,
        );
      if (stopMessage !== null) return stop(stopMessage);
      if (syncExit !== 0) return stop(`${id}: Project sync failed; rerun drive to continue`);
    }
  } catch (error) {
    return stop(messageOf(error));
  }
}
