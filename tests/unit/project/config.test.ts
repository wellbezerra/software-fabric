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

test('names the missing or malformed factory.yaml prerequisite', () => {
  const root = mkdtempSync(join(tmpdir(), 'factory-project-config-'));
  const path = join(root, 'factory.yaml');
  const github = 'github:\n  owner: o\n  repo: r\n  appId: 1\n';
  const cases: [string, string][] = [
    ['armed: true\nproject:\n  enabled: true\n', 'missing github configuration (github.owner'],
    [`armed: true\n${github}project: 3\n`, 'project must be a mapping'],
    [
      `armed: true\n${github}project:\n  enabled: true\n  status: 3\n`,
      'project.status must be a mapping',
    ],
    [
      `armed: true\n${github}project:\n  enabled: true\n  related: 3\n`,
      'project.related must be a mapping',
    ],
    [`armed: true\ngithub: 3\nproject:\n  enabled: true\n`, 'github must be a mapping'],
  ];
  try {
    for (const [text, message] of cases) {
      writeFileSync(path, text);
      expect(() => projectConfig(root, 'SPEC-001'), message).toThrow(message);
    }
    writeFileSync(
      path,
      `armed: true\n${github}project:\n  enabled: true\n  related:\n    SPEC-001:\n      - 3\n`,
    );
    expect(() => projectConfig(root, 'SPEC-001')).toThrow('related issue entry must be a mapping');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
