import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.d.ts',
        '**/__tests__/**',
        '**/*.test.{ts,tsx}',
        '**/*.stories.{ts,tsx}',
        '**/stories/**',
        '**/e2e*/**',
        '**/dist/**',
      ],
      // Branches measured 91.05% (unit suite); threshold is measured minus a ~3pt margin.
      thresholds: { statements: 80, branches: 88, functions: 85, lines: 85 },
    },

    // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
    fsModuleCache: false,
    // Local runs share the machine with other work; CI sizes itself to its runner.
    ...(process.env.CI === undefined ? { maxWorkers: 4 } : {}),
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
  },
});
