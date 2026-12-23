// Storybook's own Vite config. It deliberately does not reuse apps/web/vite.config.ts (Nitro and
// TanStack Start plugins); it only compiles React, runs Tailwind v4 and resolves the
// design-system source alias, so stories render the package's source, not its dist build.
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { webLingui } from "../apps/web/lingui-plugin.js";

const designSystemSrc = fileURLToPath(new URL("../packages/design-system/src", import.meta.url));
const sharedSrc = fileURLToPath(new URL("../packages/shared/src", import.meta.url));
const webApp = fileURLToPath(new URL("../apps/web/app", import.meta.url));

export default defineConfig({
  // App stories live beside their component in apps/web and use its Lingui catalogues.
  plugins: [react(), tailwindcss(), webLingui()],
  resolve: {
    alias: [
      { find: /^@design-system\//, replacement: `${designSystemSrc}/` },
      // Design-system source imports theme-pet helpers from @app/shared at runtime; alias the
      // workspace package to its source as well, because CI builds Storybook without building
      // any package dist first.
      { find: /^@app\/shared$/, replacement: `${sharedSrc}/index.ts` },
      { find: /^@app\/design-system$/, replacement: `${designSystemSrc}/index.ts` },
      { find: /^@app\/design-system\/motion$/, replacement: `${designSystemSrc}/motion/index.ts` },
      {
        find: /^@app\/design-system\/brand$/,
        replacement: `${designSystemSrc}/components/brand-art.ts`,
      },
      { find: /^@\//, replacement: `${webApp}/` },
      // The theme faces are dependencies of apps/web; globals.css names them by package.
      { find: /^@fontsource/, replacement: `${webApp}/../node_modules/@fontsource` },
    ],
  },
});
