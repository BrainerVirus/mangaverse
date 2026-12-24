// Storybook's own Vite config. It deliberately does not reuse apps/web/vite.config.ts (Nitro and
// TanStack Start plugins); it only compiles React, runs Tailwind v4 and resolves every
// workspace package to its source, so stories need no dist build.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { webLingui } from "../apps/web/lingui-plugin.js";

const packagesDir = fileURLToPath(new URL("../packages", import.meta.url));
const webApp = fileURLToPath(new URL("../apps/web/app", import.meta.url));

/**
 * CI builds Storybook without building any package first, and app stories reach most packages.
 * Every built entry a package exports (`./dist/x.js`) is aliased to the file it is built from.
 */
const packageSources = readdirSync(packagesDir).flatMap((directory) => {
  const { name, exports } = JSON.parse(
    readFileSync(`${packagesDir}/${directory}/package.json`, "utf8"),
  ) as { name: string; exports: Record<string, string | { default: string }> };
  return Object.entries(exports).flatMap(([subpath, target]) => {
    const built = /^\.\/dist\/(.+)\.js$/.exec(typeof target === "string" ? target : target.default);
    return built === null
      ? []
      : [
          {
            find: new RegExp(`^${name}${subpath.slice(1)}$`),
            replacement: `${packagesDir}/${directory}/src/${built[1]}.ts`,
          },
        ];
  });
});

export default defineConfig({
  // App stories live beside their component in apps/web and use its Lingui catalogues.
  plugins: [react(), tailwindcss(), webLingui()],
  resolve: {
    alias: [
      { find: /^@design-system\//, replacement: `${packagesDir}/design-system/src/` },
      ...packageSources,
      { find: /^@\//, replacement: `${webApp}/` },
      // The theme faces are dependencies of apps/web; globals.css names them by package.
      { find: /^@fontsource/, replacement: `${webApp}/../node_modules/@fontsource` },
    ],
  },
});
