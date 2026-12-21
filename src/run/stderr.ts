const TAIL = 4000;
const SHAPES = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /Bearer\s+\S+/g,
  /xox[baprs]-\S+/g,
];
const SECRET_NAME = /TOKEN|KEY|SECRET|PASS|AUTH|CREDENTIAL/i;

/** Last 4000 characters of stderr with token shapes and secret environment values replaced. */
export function stderrTail(
  stderr: string,
  env: Record<string, string | undefined>,
): string | undefined {
  if (stderr.trim() === '') return undefined;
  let text = stderr;
  const values = Object.entries(env)
    .filter(([name, value]) => SECRET_NAME.test(name) && (value?.length ?? 0) >= 8)
    .map(([, value]) => value as string)
    .sort((a, b) => b.length - a.length);
  for (const value of values) text = text.split(value).join('[redacted]');
  for (const shape of SHAPES) text = text.replace(shape, '[redacted]');
  return text.slice(-TAIL);
}

/** Last non-empty line of a stderr tail, cut to 200 characters. */
export function lastLine(tail: string): string {
  const lines = tail.split('\n').filter((l) => l.trim() !== '');
  return (lines[lines.length - 1] ?? '').trim().slice(0, 200);
}

/** The record field for a failed run, or nothing. */
export function tailField(
  failure: string | null,
  outcome: { stderr: string },
  env: Record<string, string | undefined>,
): { stderr_tail?: string } {
  const tail = failure === null ? undefined : stderrTail(outcome.stderr, env);
  return tail === undefined ? {} : { stderr_tail: tail };
}
