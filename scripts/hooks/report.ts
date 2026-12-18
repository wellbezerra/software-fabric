/** Prints one line per problem to stderr and returns the exit code. */
export function report(problems: readonly string[]): number {
  for (const problem of problems) console.error(problem);
  return problems.length > 0 ? 1 : 0;
}
