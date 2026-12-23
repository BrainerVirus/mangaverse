#!/usr/bin/env node
// Writes every logo file from the one source in packages/design-system/src/components/brand-art.ts:
// the favicon, the web app icons, the desktop icons and the README pictures.
//
// Usage: pnpm brand:build   (macOS: `iconutil` packs icon.icns; Chromium comes from Playwright)

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

import { icon, repoRoot, svgFiles } from "./art.mjs";

const write = (path, data) => writeFileSync(join(repoRoot, path), data);

for (const [path, svg] of Object.entries(svgFiles)) write(path, `${svg}\n`);

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(svg, size, transparent = true) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  return page.screenshot({ omitBackground: transparent });
}

const publicDir = "apps/web/public";
write(`${publicDir}/icon-192.png`, await png(icon("icon"), 192));
write(`${publicDir}/icon-512.png`, await png(icon("icon"), 512));
write(`${publicDir}/icon-maskable-512.png`, await png(icon("bleed"), 512, false));
write(`${publicDir}/apple-touch-icon.png`, await png(icon("bleed"), 180, false));

// The pupils are dropped up to 32px, as in the browser tab.
const render = (size, margin) => png(icon(size <= 32 ? "tab" : "icon", margin), size);

const desktopDir = "apps/desktop/build";
write(`${desktopDir}/icon.png`, await render(1024));

// ICO: a header, one 16-byte entry per size, then the PNG bytes.
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];
for (const size of icoSizes) images.push(await render(size));
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((image, index) => {
  const entry = 6 + 16 * index;
  header.writeUInt8(icoSizes[index] % 256, entry);
  header.writeUInt8(icoSizes[index] % 256, entry + 1);
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(image.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
write(`${desktopDir}/icon.ico`, Buffer.concat([header, ...images]));

// macOS icons keep Apple's 100/1024 margin around the tile.
const work = mkdtempSync(join(tmpdir(), "mv-icon-"));
const iconset = join(work, "icon.iconset");
mkdirSync(iconset);
for (const size of [16, 32, 128, 256, 512]) {
  writeFileSync(join(iconset, `icon_${size}x${size}.png`), await render(size, 100));
  writeFileSync(join(iconset, `icon_${size}x${size}@2x.png`), await render(size * 2, 100));
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(repoRoot, desktopDir, "icon.icns")]);
rmSync(work, { recursive: true });
await browser.close();
