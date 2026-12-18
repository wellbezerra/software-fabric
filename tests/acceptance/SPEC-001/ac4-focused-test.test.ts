import { describe, expect, it } from 'vitest';
import { runGate } from './support.ts';

const IT_ONLY = `import { expect, it } from 'vitest';

it.only('focused', () => {
  expect(1).toBe(1);
});
`;

const DESCRIBE_ONLY = `import { describe, expect, it } from 'vitest';

describe.only('focused block', () => {
  it('passes', () => {
    expect(1).toBe(1);
  });
});
`;

describe('AC4: a focused test fails gate:fast', () => {
  it('fails on it.only and names noFocusedTests', () => {
    const run = runGate({ 'tests/unit/focused.test.ts': IT_ONLY }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('noFocusedTests');
  });

  it('fails on describe.only and names noFocusedTests', () => {
    const run = runGate({ 'tests/unit/focused.test.ts': DESCRIBE_ONLY }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('noFocusedTests');
  });
});
