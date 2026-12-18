import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, removeFixture, runScript } from './support.ts';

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
  describe('integration failure', () => {
    let dir: string;
    beforeAll(() => {
      dir = createFixture({ 'tests/integration/x.test.ts': FAILING });
    });
    afterAll(() => {
      removeFixture(dir);
    });

    it('integration failure: gate:fast exits 0', () => {
      expect(runScript(dir, 'gate:fast').status).toBe(0);
    });

    it('integration failure: gate:full names the file', () => {
      const full = runScript(dir, 'gate:full');
      expect(full.status).not.toBe(0);
      expect(full.output).toContain('tests/integration/x.test.ts');
    });
  });

  describe('acceptance failure', () => {
    let dir: string;
    beforeAll(() => {
      dir = createFixture({
        'tests/acceptance/SPEC-999/x.test.ts': FAILING,
        'tests/integration/pass.test.ts': PASSING,
      });
    });
    afterAll(() => {
      removeFixture(dir);
    });

    it('acceptance failure: gate:fast exits 0', () => {
      expect(runScript(dir, 'gate:fast').status).toBe(0);
    });

    it('acceptance failure: gate:full names the file', () => {
      const full = runScript(dir, 'gate:full');
      expect(full.status).not.toBe(0);
      expect(full.output).toContain('tests/acceptance/SPEC-999/x.test.ts');
    });
  });
});
