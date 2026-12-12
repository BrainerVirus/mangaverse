// Storybook's own Vite config. It deliberately does not reuse apps/web/vite.config.ts (Nitro and
// TanStack Start plugins); it only compiles React, runs Tailwind v4 and resolves the
// design-system source alias, so stories render the package's source, not its dist build.
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const designSystemSrc = fileURLToPath(new URL("../packages/design-system/src", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [{ find: /^@design-system\//, replacement: `${designSystemSrc}/` }],
  },
});
