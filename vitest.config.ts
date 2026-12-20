import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Drive watches the shared node_modules target. Give each Vitest run private caches.
const cacheRoot = mkdtempSync(join(tmpdir(), 'factory-vitest-'));
process.once('exit', () => rmSync(cacheRoot, { recursive: true, force: true }));

export default defineConfig({
  cacheDir: join(cacheRoot, 'vite'),
  envDir: false,
  test: {
    fsModuleCachePath: join(cacheRoot, 'modules'),
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], testTimeout: 1000 },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          testTimeout: 10000,
        },
      },
      {
        extends: true,
        test: {
          name: 'acceptance',
          include: ['tests/acceptance/**/*.test.ts'],
          testTimeout: 10000,
          // Gate fixtures run whole gates in temp copies; too many at once starve each other.
          maxWorkers: 3,
        },
      },
    ],
  },
});
