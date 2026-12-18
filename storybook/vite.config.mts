// Storybook's own Vite config. It deliberately does not reuse apps/web/vite.config.ts (Nitro and
// TanStack Start plugins); it only compiles React, runs Tailwind v4 and resolves the
// design-system source alias, so stories render the package's source, not its dist build.
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const designSystemSrc = fileURLToPath(new URL("../packages/design-system/src", import.meta.url));
const sharedSrc = fileURLToPath(new URL("../packages/shared/src", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@design-system\//, replacement: `${designSystemSrc}/` },
      // Design-system source imports theme-pet helpers from @app/shared at runtime; alias the
      // workspace package to its source as well, because CI builds Storybook without building
      // any package dist first.
      { find: /^@app\/shared$/, replacement: `${sharedSrc}/index.ts` },
    ],
  },
});
