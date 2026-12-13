import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import assert from "node:assert/strict";

const root = "dist/static-shell/public";
const headers = Object.fromEntries(
  (await readFile(`${root}/_headers`, "utf8"))
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => [
      line.slice(0, line.indexOf(":")).trim(),
      line.slice(line.indexOf(":") + 1).trim(),
    ]),
);
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  svg: "image/svg+xml",
};
const seen = new Set();
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const file = path === "/" ? "/index.html" : path;
  const data = await readFile(root + file).catch(() => null);
  if (data && file.endsWith(".wasm")) seen.add("wasm");
  res.writeHead(data ? 200 : 404, {
    ...headers,
    "Content-Type": types[file.split(".").pop()] ?? "application/octet-stream",
  });
  res.end(data);
});
const browser = await chromium.launch();
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage();
  page.on("worker", () => seen.add("worker"));
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.violations.push([event.disposition, event.violatedDirective]),
    );
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?signIn=true`);
  await page.getByLabel("Email").waitFor({ timeout: 15000 });
  const violations = await page.evaluate(() => window.violations);
  console.log({ seen, violations: violations.slice(0, 5) });
  assert.equal(
    violations.some(([disposition]) => disposition === "enforce"),
    false,
  );
  assert.ok(seen.has("worker") && seen.has("wasm"));
} finally {
  await browser.close();
  server.close();
}
