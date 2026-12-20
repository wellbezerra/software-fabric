import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { changedFactory, snapshotLinked } from '../../../src/run/worktree.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

it('keeps the shared node_modules target unchanged when a checkout runs Vitest', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'factory-vitest-cache-'));
  try {
    const shared = join(fixture, 'shared', 'node_modules');
    const checkout = join(fixture, 'checkout');
    const unitTests = join(checkout, 'tests', 'unit');
    mkdirSync(shared, { recursive: true });
    mkdirSync(unitTests, { recursive: true });
    symlinkSync(join(root, 'node_modules', 'vitest'), join(shared, 'vitest'), 'dir');
    symlinkSync(shared, join(checkout, 'node_modules'), 'dir');
    copyFileSync(join(root, 'vitest.config.ts'), join(checkout, 'vitest.config.ts'));
    writeFileSync(join(checkout, 'package.json'), '{"type":"module"}');
    writeFileSync(
      join(unitTests, 'fixture.test.ts'),
      "import { expect, it } from 'vitest';\nit('passes', () => expect(1).toBe(1));\n",
    );

    const before = snapshotLinked(checkout);
    if (before === null) throw new Error('The shared node_modules link must be watched');
    const output = execFileSync(
      process.execPath,
      [
        join(checkout, 'node_modules', 'vitest', 'vitest.mjs'),
        'run',
        '--configLoader',
        'native',
        '--reporter=verbose',
        '--project',
        'unit',
      ],
      { cwd: checkout, encoding: 'utf8', timeout: 8000 },
    );

    expect(output).toContain('fixture.test.ts');
    const after = snapshotLinked(checkout);
    if (after === null) throw new Error('The shared node_modules link must still be watched');
    expect(changedFactory(before, after)).toEqual([]);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
