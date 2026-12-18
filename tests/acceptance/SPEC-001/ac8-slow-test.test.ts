import { describe, expect, it } from 'vitest';
import { REPO_ROOT, runGate, runScript } from './support.ts';

const SLOW = `import { expect, it } from 'vitest';

it('waits one and a half seconds', async () => {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(true).toBe(true);
});
`;

describe('AC8: a slow unit test fails, and the clean repository passes', () => {
  it('fails a 1.5 s unit test with a timeout naming the test', () => {
    const run = runGate({ 'tests/unit/slow.test.ts': SLOW }, 'gate:fast');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('waits one and a half seconds');
    expect(run.output).toContain('timed out');
  });

  it('passes gate:fast in the repository itself', () => {
    const run = runScript(REPO_ROOT, 'gate:fast');
    expect(run.status, run.output).toBe(0);
  });
});
