import { defineConfig } from 'vitest/config';

export default defineConfig({
  envDir: false,
  test: {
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
