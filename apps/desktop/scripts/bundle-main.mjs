import { cpSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  artifactDefects,
  deployConfigDefects,
  readDeployEnv,
  resolveDeployProfile,
} from "../../../scripts/check-deploy-config.mjs";

// Main and the data-host utility process ship as self-contained ESM bundles (#215, spec 04
// X8). Only `electron` (and Node's builtins, which esbuild keeps external on `platform:
// node`) stays a runtime import: workspace packages, zod, drizzle and electron-updater are
// inlined, so the asar needs no node_modules or workspace symlinks.

const desktopRoot = fileURLToPath(new URL("..", import.meta.url));
const workspaceRoot = join(desktopRoot, "../..");
const outDir = join(desktopRoot, "dist/main");

// The build profile decides whether the public Supabase config is baked (#S0). A
// `desktop-release` build without it would ship a renderer compiled with the account gate
// and a data host with no project, so this refuses before writing a bundle. The same
// resolver runs in build.mjs and the release workflow (scripts/check-deploy-config.mjs).
//
// These bundles are always the Electron static shell, whether invoked from build.mjs or
// directly by dev.mjs/`bundle:main`; without this hint an offline run would infer
// `web-served` and demand a Supabase config a local desktop build does not have.
const deployEnv = readDeployEnv({ ...process.env, MANGAVERSE_STATIC_SHELL: "1" });
const profile = resolveDeployProfile(deployEnv);
const deployDefects = deployConfigDefects(profile, deployEnv);
if (deployDefects.length > 0) {
  console.error(`[bundle-main] profile ${profile} is not configured:`);
  for (const defect of deployDefects) console.error(`  - ${defect}`);
  process.exit(1);
}
// `desktop-local` has no sync at all; `test` keeps the values so the E2E can override the
// host at launch; `desktop-release` is the packaged project identity.
const bakedConfig =
  profile === "desktop-local"
    ? { url: "", anonKey: "" }
    : { url: deployEnv.supabaseUrl, anonKey: deployEnv.anonKey };

// Bundled CJS dependencies (electron-updater among them) may reach for `require`, which
// ESM does not provide on its own. `__filename`/`__dirname` stay out: src/main/index.ts
// declares its own, and esbuild would otherwise inject a duplicate.
const cjsShims = [
  "import { createRequire as __createRequire } from 'node:module';",
  "const require = __createRequire(import.meta.url);",
].join("\n");

const shared = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["electron"],
  sourcemap: false,
  logLevel: "info",
  banner: { js: cjsShims },
  // Public sync config, baked so a packaged app's data host can reach Supabase without a
  // runtime env. The profile name travels with it so `data-host-process.ts` can refuse a
  // launch-time override in a release build (the renderer's config is already baked).
  define: {
    __MANGAVERSE_BUILD_PROFILE__: JSON.stringify(profile),
    __MANGAVERSE_BUILD_SUPABASE_URL__: JSON.stringify(bakedConfig.url),
    __MANGAVERSE_BUILD_SUPABASE_ANON_KEY__: JSON.stringify(bakedConfig.anonKey),
  },
};

await Promise.all([
  build({
    ...shared,
    entryPoints: [join(desktopRoot, "src/main/index.ts")],
    outfile: join(outDir, "index.js"),
  }),
  build({
    ...shared,
    entryPoints: [join(desktopRoot, "src/main/data-host-process.ts")],
    outfile: join(outDir, "data-host-process.js"),
  }),
]);

// Drizzle reads the migration SQL from disk. Main points the data host at this copy
// (`MANGAVERSE_MIGRATIONS_FOLDER`), so the bundle does not depend on the workspace layout.
cpSync(join(workspaceRoot, "packages/db/migrations"), join(outDir, "migrations"), {
  recursive: true,
});

// A build that reported success but lost the defines is the silent failure this guard
// exists to stop: assert the bundled bytes carry the project before packaging them.
const artifactProblems = artifactDefects(profile, deployEnv, outDir);
if (artifactProblems.length > 0) {
  console.error(`[bundle-main] the ${profile} bundle is not sync-configured:`);
  for (const defect of artifactProblems) console.error(`  - ${defect}`);
  process.exit(1);
}

console.log(`Bundled main, data host and migrations (profile ${profile}).`);
