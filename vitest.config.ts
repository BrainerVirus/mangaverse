import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
    fsModuleCache: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'packages/**/src/**/*.{ts,tsx}',
        'apps/web/app/**/*.{ts,tsx}',
        'apps/desktop/src/**/*.{ts,tsx}',
      ],
      exclude: [
        '**/*.d.ts',
        '**/__tests__/**',
        '**/*.test.{ts,tsx}',
        '**/*.stories.{ts,tsx}',
        '**/stories/**',
        '**/e2e*/**',
        '**/dist/**',
        '**/node_modules/**',
      ],
    },
  },
});
