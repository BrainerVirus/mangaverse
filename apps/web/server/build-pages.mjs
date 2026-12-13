import { build } from "vite";

await build({
  configFile: false,
  publicDir: false,
  envPrefix: ["SUPABASE_URL", "SUPABASE_ANON_KEY"],
  build: {
    outDir: "dist/static-shell/public",
    emptyOutDir: false,
    lib: { entry: "server/pages-worker.ts", formats: ["es"], fileName: () => "_worker.js" },
  },
});
