// The logo's still pictures as SVG text, drawn from the app's own geometry
// (packages/design-system/src/components/brand-art.ts) and theme colours
// (apps/web/app/features/theme/). Nothing here copies a path or a colour.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = join(here, "..", "..");
// esbuild is already a desktop dependency (scripts/email resolves it the same way).
export const esbuild = createRequire(join(repoRoot, "apps", "desktop", "package.json"))("esbuild");

const bundled = await esbuild.build({
  stdin: {
    contents: `
      export * from "./packages/design-system/src/components/brand-art.ts";
      export { resolveBrandColors, resolveTabIconColors } from "./apps/web/app/features/theme/brand-colors.ts";
      export { getThemePreset, MANGA_THEME_IDS } from "./apps/web/app/features/theme/presets.ts";
    `,
    resolveDir: repoRoot,
    loader: "ts",
  },
  alias: { "@app/shared": join(repoRoot, "packages", "shared", "src", "theme-pet.ts") },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  logLevel: "silent",
});
const source = Buffer.from(bundled.outputFiles[0].contents).toString("base64");
const { brandMark, brandSvg, brandTile, getThemePreset, MANGA_THEME_IDS, resolveBrandColors } =
  await import(`data:text/javascript;base64,${source}`);

const lettering = JSON.parse(readFileSync(join(here, "lettering.json"), "utf8"));
const BRAND_THEME = "hanko-pop";
const brand = resolveBrandColors(BRAND_THEME, "light");

/** One theme's colours for pictures that show it outside the app. */
function palette(id, mode) {
  const preset = getThemePreset(id);
  const colors = preset[mode];
  const overrides = preset.overrides[mode];
  return {
    name: preset.name,
    pet: preset.pet,
    font: preset.font.family,
    weight: preset.font.weight,
    upper: preset.font.wordmarkCase === "uppercase",
    bg: colors.background,
    surface: colors.surface,
    ink: colors.foreground,
    muted: overrides["--muted-foreground"],
    edge: preset.material[mode].edge,
    rule: colors.border,
    accent: colors.primary,
    onAccent: overrides["--primary-foreground"],
    radius: resolveBrandColors(id, mode).radius,
    edgeWidth: Number.parseFloat(preset.geometry.edgeWidth),
  };
}

export const palettes = (mode) =>
  Object.fromEntries(MANGA_THEME_IDS.map((id) => [id, palette(id, mode)]));

/** The mark standing on a page instead of a tile. */
const markColors = (p, mode) => ({
  head: p.ink,
  book: p.accent,
  eye: mode === "dark" ? p.bg : p.surface,
  line: p.onAccent,
  gap: p.bg,
});

/** Tile icons by layout; `margin` insets the tile on Apple's 1024 icon grid. */
export function icon(layout, margin = 0) {
  const tile = brandTile(brand, layout);
  if (margin === 0) return brandSvg(tile);
  const inset = (64 * margin) / 1024;
  return brandSvg(
    `<g transform="translate(${inset} ${inset}) scale(${(1024 - 2 * margin) / 1024})">${tile}</g>`,
  );
}

const text = (key, x, y, fill, middle = false) => {
  const { d, width } = lettering[key];
  return `<path transform="translate(${middle ? x - width / 2 : x} ${y})" fill="${fill}" d="${d}"/>`;
};

const BLINK =
  "<style>@keyframes b{0%,94%,100%{transform:scaleY(1)}97%{transform:scaleY(.08)}}@media (prefers-reduced-motion:no-preference){.brand-eye{animation:b 5s infinite;transform-box:fill-box;transform-origin:center}}</style>";

function banner(mode) {
  const p = palette(BRAND_THEME, mode);
  // Sumi, the brand face, comes first and holds the brand's red book; Pon takes Sumi & Tone's.
  const pets = MANGA_THEME_IDS.map((id) => palette(id, mode).pet);
  [pets[0], pets[1]] = [pets[1], pets[0]];
  const readers = MANGA_THEME_IDS.map((id, index) => {
    const theme = palette(id, mode);
    const colors = { ...markColors(p, mode), book: theme.accent, line: theme.onAccent };
    return `<g transform="translate(${40 + index * 163} ${index % 2 ? 202 : 188}) scale(2.25)">${brandMark(colors, pets[index])}</g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 340" role="img" aria-label="MangaVerse: Manga, comics and webtoons, kept on your own device.">${BLINK}<defs><clipPath id="c"><rect width="1200" height="340" rx="22"/></clipPath></defs><g clip-path="url(#c)"><rect width="1200" height="340" fill="${p.bg}"/>${text("wordmark", 600, 108, p.ink, true)}${text("tagline", 600, 156, p.muted, true)}${readers.join("")}</g></svg>`;
}

function flow(mode) {
  const p = palette(BRAND_THEME, mode);
  const box = (x, key, y) =>
    `<rect x="${x}" y="40" width="210" height="130" rx="14" fill="${p.surface}" stroke="${p.edge}" stroke-width="3"/>${text(key, x + 105, y, p.ink, true)}`;
  const mark = brandMark({ ...markColors(p, mode), gap: p.surface });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 210" role="img" aria-label="A source sends pages to MangaVerse, which keeps them in your library on your device"><rect width="840" height="210" rx="16" fill="${p.bg}"/>${box(30, "sources", 112)}${box(315, "app", 152)}${box(600, "device", 112)}<g transform="translate(378 48) scale(1.3)">${mark}</g><path d="M246 105H303M531 105H588" stroke="${p.accent}" stroke-width="5" stroke-linecap="round"/><path d="M296 95L309 105 296 115zM581 95L594 105 581 115z" fill="${p.accent}"/></svg>`;
}

/** Every generated text file, by repository path. `brand.test.mjs` fails when one is stale. */
export const svgFiles = {
  "apps/web/public/favicon.svg": icon("tab"),
  "docs/brand/banner-light.svg": banner("light"),
  "docs/brand/banner-dark.svg": banner("dark"),
  "docs/brand/how-it-works-light.svg": flow("light"),
  "docs/brand/how-it-works-dark.svg": flow("dark"),
};
