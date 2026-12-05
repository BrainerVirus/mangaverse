/**
 * A0 long-strip baseline with decoded-image memory.
 *
 * Run against a production web build (`pnpm --filter @app/web build` then
 * `PORT=5201 pnpm --filter @app/web start`) with recorded MangaDex fixtures:
 *
 *   node apps/web/e2e-production/long-strip-baseline.mjs
 *
 * JS heap excludes decoded images. Renderer RSS is read from the Chromium
 * renderer process (CDP SystemInfo + ps) so the decoded 800x6000 bitmap is
 * counted. Numbers are a baseline for the named machine, not a budget.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5201";
const fixtures = new URL("../../../packages/extensions/src/mangadex/fixtures/", import.meta.url);
const MANGA = "dev-md-dc332d04-d3b0-413c-a767-70f5e451b031";
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=",
  "base64",
);

/** A real 800x6000 8-bit grayscale PNG: ~19 MB decoded per page in Chromium. */
function png(width, height) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width, 0x80)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PAGE = png(800, 6000);
const fixture = (name) => readFileSync(new URL(name, fixtures), "utf8");

function rssMiB(pid) {
  try {
    const kb = Number(
      execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim(),
    );
    return Number.isFinite(kb) ? kb / 1024 : 0;
  } catch {
    return 0;
  }
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const cdp = await page.context().newCDPSession(page);
const browserCdp = await browser.newBrowserCDPSession();
await cdp.send("Performance.enable");

await page.route("**/api.mangadex.org/**", async (route) => {
  const url = route.request().url();
  let body;
  if (url.includes("/at-home/server/")) body = fixture("at-home.json");
  else if (/\/manga\/[^/?]+\/feed/.test(url)) body = fixture("feed.json");
  else if (/\/manga\/[^/?]+(\?|$)/.test(url)) body = fixture("detail.json");
  else body = fixture("search.json");
  await route.fulfill({ status: 200, contentType: "application/json", body });
});
await page.route("**/uploads.mangadex.org/**", (route) =>
  route.fulfill({ status: 200, contentType: "image/jpeg", body: TINY_JPEG }),
);
await page.route("**/*.mangadex.network/**", (route) =>
  route.fulfill({ status: 200, contentType: "image/png", body: PAGE }),
);

await page.goto(`${BASE}/onboarding`);
for (let step = 0; step < 4; step += 1) {
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.waitFor({ state: "visible", timeout: 20_000 });
  await next.click();
}
await page.getByRole("button", { name: "Finish without provider" }).click();
await page.waitForURL(/\/library/, { timeout: 20_000 });

async function sample(label) {
  const metrics = await cdp.send("Performance.getMetrics");
  const value = (name) => metrics.metrics.find((metric) => metric.name === name)?.value ?? 0;
  const info = await browserCdp.send("SystemInfo.getProcessInfo");
  const rendererRss = info.processInfo
    .filter((process) => process.type === "renderer")
    .reduce((sum, process) => sum + rssMiB(process.id), 0);
  const dom = await page.evaluate(() => {
    const strip = document.querySelector('[data-testid="reader-scroll-view"]');
    const image = strip?.querySelector("img");
    return {
      mountedRows: strip?.querySelectorAll("[data-page-index]").length ?? 0,
      rowsWithImage: strip?.querySelectorAll("[data-page-index] img").length ?? 0,
      tiles: strip?.querySelectorAll("[data-page-tile]").length ?? 0,
      nodes: document.querySelectorAll("*").length,
      natural:
        image === null || image === undefined
          ? null
          : `${image.naturalWidth}x${image.naturalHeight}`,
    };
  });
  process.stdout.write(
    `${JSON.stringify({
      label,
      jsHeapUsedMiB: Math.round((value("JSHeapUsedSize") / 1048576) * 10) / 10,
      jsHeapTotalMiB: Math.round((value("JSHeapTotalSize") / 1048576) * 10) / 10,
      rendererRssMiB: Math.round(rendererRss * 10) / 10,
      ...dom,
    })}\n`,
  );
}

await page.goto(`${BASE}/settings/reader`);
await page.getByRole("combobox", { name: "Reading mode", exact: true }).click();
await page.getByRole("option", { name: "Vertical (webtoon)", exact: true }).click();
await page.waitForTimeout(1200);
await sample("library before reader");

await page.goto(`${BASE}/manga/${MANGA}`);
await page.getByRole("button", { name: /Ch\. 1 - The Summoner/ }).click({ force: true });
const strip = page.getByTestId("reader-scroll-view");
await strip.waitFor({ timeout: 30_000 });
await page.getByText("1 / 37").waitFor({ state: "attached" });
await page.waitForTimeout(1500);
await sample("strip opened");

for (const fraction of [0.25, 0.5, 0.75, 1]) {
  await strip.evaluate((element, position) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * position;
  }, fraction);
  await page.waitForTimeout(1200);
  await sample(`strip scrolled ${fraction * 100}%`);
}

process.stdout.write(`browser ${browser.version()}\n`);
await browser.close();
