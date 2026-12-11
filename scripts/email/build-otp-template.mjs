#!/usr/bin/env node
// Renders `scripts/email/OtpEmail.tsx` to the static HTML that Supabase serves:
// `supabase/templates/magic_link.html` (referenced by `supabase/config.jsonc
// auth.email.template.magic_link.content_path` and pasted into the hosted dashboard).
//
// Usage:
//   node scripts/email/build-otp-template.mjs            write the template
//   node scripts/email/build-otp-template.mjs --check    exit 1 if the file drifted
//   node scripts/email/build-otp-template.mjs --stdout   print the rendered HTML
//
// Tooling: no new dependency. `esbuild` and `react`/`react-dom` are already in the
// workspace (`apps/desktop` and `apps/web`); the script resolves them from those
// package manifests. esbuild bundles the TSX plus React's server renderer into a
// throwaway module in the OS temp dir, which is imported to produce `renderToStaticMarkup`.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const TSX_PATH = join(here, "OtpEmail.tsx");
const OUT_PATH = join(repoRoot, "supabase", "templates", "magic_link.html");

const webRequire = createRequire(join(repoRoot, "apps", "web", "package.json"));
const desktopRequire = createRequire(join(repoRoot, "apps", "desktop", "package.json"));

async function renderHtml() {
  const esbuild = desktopRequire("esbuild");
  const alias = {
    react: webRequire.resolve("react"),
    "react-dom": webRequire.resolve("react-dom"),
    "react-dom/server": webRequire.resolve("react-dom/server"),
    "react/jsx-runtime": webRequire.resolve("react/jsx-runtime"),
  };

  const entry = [
    'import { renderToStaticMarkup } from "react-dom/server";',
    `import OtpEmail from ${JSON.stringify(TSX_PATH)};`,
    "export const html = renderToStaticMarkup(OtpEmail());",
  ].join("\n");

  const result = await esbuild.build({
    stdin: { contents: entry, resolveDir: here, loader: "js" },
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    write: false,
    alias,
    logLevel: "silent",
  });

  const dir = mkdtempSync(join(tmpdir(), "mv-otp-build-"));
  const file = join(dir, "render.cjs");
  writeFileSync(file, result.outputFiles[0].contents);
  try {
    const { html } = webRequire(file);
    // Supabase template files are text; keep a trailing newline so `--check` and editors agree.
    return `${html}\n`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = new Set(process.argv.slice(2));
const html = await renderHtml();

if (args.has("--stdout")) {
  process.stdout.write(html);
} else if (args.has("--check")) {
  let committed;
  try {
    committed = readFileSync(OUT_PATH, "utf8");
  } catch {
    console.error(`--check: ${OUT_PATH} is missing; run the build script.`);
    process.exit(1);
  }
  if (committed !== html) {
    console.error("--check: supabase/templates/magic_link.html is out of date.");
    console.error("Run `node scripts/email/build-otp-template.mjs` and commit the result.");
    process.exit(1);
  }
  process.stdout.write("--check: supabase/templates/magic_link.html is in sync.\n");
} else {
  writeFileSync(OUT_PATH, html);
  process.stdout.write(
    `Wrote supabase/templates/magic_link.html (${Buffer.byteLength(html)} bytes).\n`,
  );
}
