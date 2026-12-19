import { spawn } from 'node:child_process';
import type { Launcher, LaunchOutcome, LaunchSpec } from './types.ts';

const LIMIT = 16 * 1024 * 1024;

/**
 * Builds a launcher that spawns `spec.command` detached and kills the whole process group on
 * timeout. `prefix` arguments go before `spec.args` (used by tests to run a script).
 */
export function createLauncher(prefix: string[] = []): Launcher {
  return (spec: LaunchSpec) =>
    new Promise<LaunchOutcome>((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;
      // A background child of the session must not outlive it: kill the whole group at every end.
      const killGroup = () => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        } catch {
          // ESRCH: nobody is left in the group.
        }
      };
      const finish = (outcome: LaunchOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        killGroup();
        resolve(outcome);
      };
      const child = spawn(spec.command, [...prefix, ...spec.args], {
        cwd: spec.cwd,
        env: spec.env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup();
        child.kill('SIGKILL');
      }, spec.timeoutMs);
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < LIMIT) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < LIMIT) stderr += chunk.toString('utf8');
      });
      child.on('error', (error: NodeJS.ErrnoException) =>
        finish({
          exitCode: null,
          stdout,
          stderr,
          timedOut,
          spawnError: error.code ?? error.message,
        }),
      );
      child.on('exit', killGroup);
      child.on('close', (code) => finish({ exitCode: code, stdout, stderr, timedOut }));
    });
}

/** The default launcher: spawns the real `claude` binary. Never used by tests. */
export const defaultLauncher: Launcher = createLauncher();
