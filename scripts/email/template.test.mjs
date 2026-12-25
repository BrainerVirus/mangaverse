import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { jsoncToJson } from "../sync/supabase-config.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const TEMPLATE_PATH = join(repoRoot, "supabase", "templates", "magic_link.html");
const BUILD_SCRIPT = join(here, "build-email-templates.mjs");
const CONFIG_PATH = join(repoRoot, "supabase", "config.jsonc");
const html = readFileSync(TEMPLATE_PATH, "utf8");

test("renders the Supabase one-time-code placeholder verbatim", () => {
  assert.ok(html.includes("{{ .Token }}"), "magic_link.html must render {{ .Token }}");
  assert.equal(html.split("{{ .Token }}").length - 1, 1, "the placeholder appears exactly once");
});

test("loads no external assets, stylesheets, fonts or scripts", () => {
  assert.doesNotMatch(html, /https?:\/\//i, "no absolute URLs");
  assert.doesNotMatch(html, /\b(?:src|href)\s*=/i, "no src/href attributes");
  assert.doesNotMatch(html, /<script\b|<link\b|@import\b|url\(/i, "no external loads");
});

test("keeps the layout inline and gives dark mode a media query", () => {
  const inlineStyles = html.match(/style="[^"]+"/g) ?? [];
  assert.ok(inlineStyles.length >= 12, `expected inline styles, found ${inlineStyles.length}`);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
  assert.doesNotMatch(html, /display:\s*(?:flex|grid)/i, "table layout only");
});

test("stays small enough for email clients", () => {
  const bytes = statSync(TEMPLATE_PATH).size;
  assert.ok(bytes < 100 * 1024, `template is ${bytes} bytes, expected under 100KB`);
  assert.ok(bytes > 0, "template is not empty");
});

test("config.jsonc still points Supabase at this template and a 6-digit 10-minute code", () => {
  const config = JSON.parse(jsoncToJson(readFileSync(CONFIG_PATH, "utf8")));
  const auth = config.auth;
  assert.equal(auth.email.template.magic_link.content_path, "./supabase/templates/magic_link.html");
  assert.equal(typeof auth.email.template.magic_link.subject, "string");
  assert.equal(auth.email.otp_length, 6);
  assert.equal(auth.email.otp_expiry, 600);
});

test("--check regenerates the identical committed HTML", () => {
  const stdout = execFileSync(process.execPath, [BUILD_SCRIPT, "--check"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.match(stdout, /in sync/);
});
