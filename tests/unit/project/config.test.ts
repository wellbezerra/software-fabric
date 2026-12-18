import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { projectConfig, projectEnabled } from '../../../src/project/config.ts';

test('requires explicit opt-in and applies only the requested status override', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-project-config-'));
  const path = join(root, 'factory.yaml');
  try {
    writeFileSync(path, 'armed: true\n');
    expect(projectEnabled(root)).toBe(false);
    expect(() => projectConfig(root)).toThrow('enable project sync');
    writeFileSync(
      path,
      `armed: true
github:
  owner: owner
  repo: repo
  appId: 123
project:
  enabled: true
  status:
    draft: Planned
`,
    );
    expect(projectEnabled(root)).toBe(true);
    expect(projectConfig(root).status).toMatchObject({
      draft: 'Planned',
      blocked: 'Blocked',
      merged: 'Done',
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
