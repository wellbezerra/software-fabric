import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, diagnosticLines, repo, repoCopy } from './support.ts';

/**
 * Runs the unit project's skills tests inside a temp copy of the repository. The native config
 * loader keeps vitest from bundling the config into the shared `node_modules/.vite-temp`.
 */
function unitSkills(cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        join(repo, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--configLoader',
        'native',
        '--project',
        'unit',
        'tests/unit/skills',
      ],
      {
        cwd,
        env: { HOME: process.env.HOME ?? '', PATH: process.env.PATH ?? '', NO_COLOR: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? -1, output }));
  });
}

describe('SPEC-017 AC3: gate coverage', () => {
  afterEach(cleanup);

  it('AC3: the skills unit test passes on the repository skills in a copy', async () => {
    const dir = await repoCopy();
    const outcome = await unitSkills(dir);
    expect(outcome.code).toBe(0);
  }, 10_000);

  it('AC3: the skills unit test fails and names an invalid skill', async () => {
    const dir = await repoCopy();
    const file = join(dir, 'skills/planner/SKILL.md');
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace(/^name:.*$/m, 'name: planning'));
    const outcome = await unitSkills(dir);
    expect(outcome.code).not.toBe(0);
    expect(outcome.output).toContain('planner');
    expect(diagnosticLines(outcome.output).length).toBeGreaterThan(0);
  }, 10_000);
});
