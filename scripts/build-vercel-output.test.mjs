import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { buildVercelOutput } from "./build-vercel-output.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "vercel-output-"));
  const source = join(root, "public");
  mkdirSync(join(source, "assets"), { recursive: true });
  for (const [name, body] of Object.entries({
    "index.html": "<!doctype html>",
    "theme-boot.js": "boot",
    "sw.js": "sw",
    "assets/app-abc.js": "app",
    "assets/_headers": "nested files are ordinary assets",
    "_worker.js": "cloudflare worker",
    _headers: "/*",
    _redirects: "/*  /index.html  200",
  })) {
    writeFileSync(join(source, name), body);
  }
  return { root, source, dest: join(root, "vercel") };
}

test("copies the static shell and drops every Cloudflare-only file", () => {
  const { root, source, dest } = fixture();
  try {
    const files = buildVercelOutput({ source, dest });
    assert.deepEqual(files, [
      "assets/_headers",
      "assets/app-abc.js",
      "index.html",
      "sw.js",
      "theme-boot.js",
    ]);
    for (const name of ["_worker.js", "_headers", "_redirects"]) {
      assert.equal(existsSync(join(dest, name)), false, `${name} must not ship`);
    }
    assert.equal(readFileSync(join(dest, "index.html"), "utf8"), "<!doctype html>");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("replaces a stale output instead of merging into it", () => {
  const { root, source, dest } = fixture();
  try {
    mkdirSync(dest);
    writeFileSync(join(dest, "stale.js"), "old");
    buildVercelOutput({ source, dest });
    assert.equal(existsSync(join(dest, "stale.js")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("refuses a source without a built shell and an overlapping destination", () => {
  const { root, source } = fixture();
  try {
    assert.throws(
      () => buildVercelOutput({ source: join(root, "missing"), dest: join(root, "o") }),
      /index\.html/,
    );
    assert.throws(
      () => buildVercelOutput({ source, dest: join(source, "out") }),
      /must not contain/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
