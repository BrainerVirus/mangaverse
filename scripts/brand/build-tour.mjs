#!/usr/bin/env node
// Builds the self-contained "How MangaVerse works" page into a directory. `pnpm storybook:build`
// runs it after Storybook, so the existing Pages site serves it at /mangaverse/how-it-works/.
//
// Usage: node scripts/brand/build-tour.mjs <output directory>

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { esbuild, palettes, repoRoot, svgFiles } from "./art.mjs";

const FONTS = [
  ["Inter Variable", "100 900", "@fontsource-variable/inter", "inter-latin-wght-normal"],
  ["Dela Gothic One", "400", "@fontsource/dela-gothic-one", "dela-gothic-one-latin-400-normal"],
  ["Shippori Mincho", "600", "@fontsource/shippori-mincho", "shippori-mincho-latin-600-normal"],
  [
    "Cormorant Garamond",
    "500 700",
    "@fontsource-variable/cormorant-garamond",
    "cormorant-garamond-latin-wght-normal",
  ],
  ["Anton", "400", "@fontsource/anton", "anton-latin-400-normal"],
  ["Zen Maru Gothic", "700", "@fontsource/zen-maru-gothic", "zen-maru-gothic-latin-700-normal"],
  ["Chakra Petch", "700", "@fontsource/chakra-petch", "chakra-petch-latin-700-normal"],
  [
    "JetBrains Mono",
    "100 800",
    "@fontsource-variable/jetbrains-mono",
    "jetbrains-mono-latin-wght-normal",
  ],
];

const [target] = process.argv.slice(2);
if (target === undefined) throw new Error("Usage: build-tour.mjs <output directory>");
const out = resolve(target);
const here = join(repoRoot, "scripts", "brand");
mkdirSync(join(out, "fonts"), { recursive: true });

const faces = FONTS.map(([family, weight, pkg, file]) => {
  const from = join(repoRoot, "packages/design-system/node_modules", pkg, "files", `${file}.woff2`);
  copyFileSync(from, join(out, "fonts", `${file}.woff2`));
  return `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url("./fonts/${file}.woff2") format("woff2")}`;
});

copyFileSync(join(here, "tour.html"), join(out, "index.html"));
writeFileSync(join(out, "favicon.svg"), svgFiles["apps/web/public/favicon.svg"]);
await esbuild.build({
  entryPoints: [join(here, "tour.js"), join(here, "tour.css")],
  outdir: out,
  bundle: true,
  minify: true,
  charset: "utf8",
  format: "esm",
  target: "es2022",
  banner: { css: faces.join("\n") },
  external: ["./fonts/*"],
  define: { PALETTES: JSON.stringify({ light: palettes("light"), dark: palettes("dark") }) },
  logLevel: "warning",
});
