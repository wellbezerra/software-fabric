import { describe, expect, it } from 'vitest';
import { runScript, withFixture } from './support.ts';

const FAILING = `import { expect, it } from 'vitest';

it('fails on purpose', () => {
  expect(1).toBe(2);
});
`;

const PASSING = `import { expect, it } from 'vitest';

it('passes', () => {
  expect(1).toBe(1);
});
`;

describe('AC7: the layers are separated and gate:full covers all three', () => {
  it('integration failure: gate:fast exits 0, gate:full names the file', () => {
    const runs = withFixture({ 'tests/integration/x.test.ts': FAILING }, (dir) => ({
      fast: runScript(dir, 'gate:fast'),
      full: runScript(dir, 'gate:full'),
    }));
    expect(runs.fast.status).toBe(0);
    expect(runs.full.status).not.toBe(0);
    expect(runs.full.output).toContain('tests/integration/x.test.ts');
  });

  it('acceptance failure: gate:fast exits 0, gate:full names the file', () => {
    const runs = withFixture(
      {
        'tests/acceptance/SPEC-999/x.test.ts': FAILING,
        'tests/integration/pass.test.ts': PASSING,
      },
      (dir) => ({
        fast: runScript(dir, 'gate:fast'),
        full: runScript(dir, 'gate:full'),
      }),
    );
    expect(runs.fast.status).toBe(0);
    expect(runs.full.status).not.toBe(0);
    expect(runs.full.output).toContain('tests/acceptance/SPEC-999/x.test.ts');
  });
});
