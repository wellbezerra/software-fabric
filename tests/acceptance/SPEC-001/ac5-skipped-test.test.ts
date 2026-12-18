import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

const IT_SKIP = `import { expect, it } from 'vitest';

it.skip('skipped', () => {
  expect(1).toBe(1);
});
`;

const DESCRIBE_SKIP = `import { describe, expect, it } from 'vitest';

describe.skip('skipped block', () => {
  it('passes', () => {
    expect(1).toBe(1);
  });
});
`;

describe('AC5: a skipped test fails gate:fast', () => {
  it('fails on it.skip and names noSkippedTests', () => {
    const run = runGate({ 'tests/unit/skipped.test.ts': IT_SKIP }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('noSkippedTests');
  });

  it('fails on describe.skip and names noSkippedTests', () => {
    const run = runGate({ 'tests/unit/skipped.test.ts': DESCRIBE_SKIP }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('noSkippedTests');
  });
});
