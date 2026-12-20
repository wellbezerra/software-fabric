import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, cli } from './support.ts';

describe('SPEC-017 AC7: skills usage', () => {
  afterEach(cleanup);

  it.each([
    ['an unknown subcommand', ['skills', 'bogus'], 'bogus'],
    ['an extra argument to check', ['skills', 'check', 'extra-arg'], 'extra-arg'],
    ['an unknown flag', ['skills', 'check', '--unknown-flag'], '--unknown-flag'],
    ['an unknown subcommand alone', ['skills', 'lint'], 'lint'],
  ])(
    'AC7: %s exits 2 and names the problem',
    async (_label, args, named) => {
      const outcome = await cli(args);
      expect(outcome.code).toBe(2);
      expect(outcome.stderr).toContain(named);
    },
    10_000,
  );

  it('AC7: a --dir flag without a path exits 2', async () => {
    const outcome = await cli(['skills', 'check', '--dir']);
    expect(outcome.code).toBe(2);
    expect(outcome.stderr.length).toBeGreaterThan(0);
  }, 10_000);
});
