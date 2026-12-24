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
      thresholds: { statements: 90, branches: 80, functions: 90, lines: 90 },
    },

    // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
    fsModuleCache: false,
    // Local runs share the machine with other work; CI sizes itself to its runner.
    ...(process.env.CI === undefined ? { maxWorkers: 4 } : {}),
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // UI SDK dialog gaps in jsdom; a no-op in the node environment.
    setupFiles: ['./src/test-setup.ts'],
  },
});
