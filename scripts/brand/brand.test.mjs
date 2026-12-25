import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { palettes, repoRoot, svgFiles } from "./art.mjs";

for (const [path, svg] of Object.entries(svgFiles)) {
  test(`${path} is drawn from the current logo source`, () => {
    assert.equal(
      readFileSync(join(repoRoot, path), "utf8").trim(),
      svg,
      "stale: run pnpm brand:build",
    );
  });
}

test("the README pictures need no font", () => {
  for (const [path, svg] of Object.entries(svgFiles)) assert.doesNotMatch(svg, /<text/, path);
});

test("the Windows icon holds every size as a PNG", () => {
  const ico = readFileSync(join(repoRoot, "apps/desktop/build/icon.ico"));
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
    const entry = 6 + 16 * index;
    const image = ico.subarray(ico.readUInt32LE(entry + 12));
    assert.equal(image.toString("latin1", 1, 4), "PNG");
    assert.equal(image.readUInt32BE(16), ico[entry] || 256);
    return image.readUInt32BE(16);
  });
  assert.deepEqual(sizes, [16, 24, 32, 48, 64, 128, 256]);
});

test("the tour page is self-contained and carries all seven themes", () => {
  const out = mkdtempSync(join(tmpdir(), "mv-tour-"));
  try {
    execFileSync(process.execPath, [join(repoRoot, "scripts/brand/build-tour.mjs"), out]);
    const read = (name) => readFileSync(join(out, name), "utf8");
    const html = read("index.html");
    for (const [, url] of html.matchAll(/<(?:link|script|img)[^>]*(?:href|src)="([^"]+)"/g)) {
      assert.ok(readdirSync(out).includes(url), url);
    }
    const css = read("tour.css");
    const fonts = [...css.matchAll(/url\("?\.\/fonts\/([^")]+)"?\)/g)].map(([, name]) => name);
    assert.deepEqual(fonts.sort(), readdirSync(join(out, "fonts")).sort());
    assert.doesNotMatch(css + read("tour.js"), /https?:/);
    for (const { name } of Object.values(palettes("light")))
      assert.ok(read("tour.js").includes(name));
  } finally {
    rmSync(out, { recursive: true });
  }
});
