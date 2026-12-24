import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { webLingui } from '../web/lingui-plugin.js';

export default defineConfig({
  plugins: [webLingui()],
  // The desktop test imports `@app/web/app/router.js`, whose graph uses the web
  // app's `@/*` alias (apps/web/tsconfig.json) — mirror it here.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../web/app', import.meta.url)),
    },
  },
  // src/renderer/ is covered by tsconfig.renderer.json, but Vite resolves the
  // nearest tsconfig.json, which sets `jsx: preserve`. Without this the JSX
  // reaches the SSR transform unparsed.
  oxc: { jsx: { runtime: 'automatic' } },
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
      thresholds: { statements: 90, branches: 85, functions: 85, lines: 90 },
    },

    // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
    fsModuleCache: false,
    // Local runs share the machine with other work; CI sizes itself to its runner.
    ...(process.env.CI === undefined ? { maxWorkers: 4 } : {}),
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts', 'scripts/**/*.{test,spec}.mjs'],
    // App import pulls the web router graph; CI runners can exceed the default 5s.
    testTimeout: 15_000,
  },
});
