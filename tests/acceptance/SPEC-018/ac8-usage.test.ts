import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, cli, drive, fakeLaunchers, fixture, SPEC } from './support.ts';

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe('SPEC-018 AC8: usage', () => {
  afterEach(cleanup);

  const cases: [string, string[], string][] = [
    ['a malformed spec id', ['drive', 'SPEC-18'], 'SPEC-18'],
    ['a missing spec id', ['drive'], 'SPEC'],
    ['a --rail without role=rail', ['drive', SPEC, '--rail', 'implementer'], 'implementer'],
    ['an unknown role in --rail', ['drive', SPEC, '--rail', 'wizard=claude'], 'wizard'],
    ['an unknown rail in --rail', ['drive', SPEC, '--rail', 'implementer=gemini'], 'gemini'],
  ];

  it.each(cases)(
    'AC8: %s exits 2 and names the problem',
    async (_label, args, named) => {
      const fx = await fixture();
      const out = await cli(fx, args);

      expect(out.code).toBe(2);
      expect(out.stderr).toContain(named);
      expect(await exists(join(fx.dir, '.factory/runs', SPEC))).toBe(false);
    },
    10_000,
  );

  it('AC8: the in-process form rejects a malformed spec id with exit code 2 and names it', async () => {
    const fx = await fixture();
    const { calls, launcher } = fakeLaunchers(fx);
    const result = await drive(fx, ['SPEC-18'], { launcher });

    expect(result.exitCode).toBe(2);
    expect(`${result.error ?? ''} ${result.stderr}`).toContain('SPEC-18');
    expect(calls).toHaveLength(0);
  }, 10_000);
});
