// Runs every story as a browser test (Chromium through Playwright) with the a11y addon at
// `test: 'error'`, so an axe violation or a failed play function fails the run.
import { fileURLToPath } from "node:url";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.mjs";

export default mergeConfig(
  viteConfig,
  defineConfig({
    plugins: [
      storybookTest({
        configDir: fileURLToPath(new URL("./.storybook", import.meta.url)),
        storybookScript: "pnpm storybook:dev --no-open",
      }),
    ],
    test: {
      name: "storybook",
      // Concurrent runs race on node_modules/.vitest-cache cleanup (ENOTEMPTY, #261).
      fsModuleCache: false,
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        instances: [{ browser: "chromium" }],
      },
    },
  }),
);
