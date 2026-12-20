#!/usr/bin/env node
/**
 * Assemble the Vercel output directory from the static shell (overhaul/10-web.md W2).
 *
 * The shell build is host-neutral, but the Cloudflare Pages path adds `_worker.js`,
 * `_headers` and `_redirects` next to it. Vercel reads its headers, rewrites and
 * functions from `vercel.json` and `api/`, so none of those files may ship in the
 * Vercel output: they would be served as public static files.
 *
 * Usage:
 *   node scripts/build-vercel-output.mjs [--source <dir>] [--dest <dir>]
 * Defaults (relative to apps/web): dist/static-shell/public -> dist/vercel.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** Root-level files only the Cloudflare Pages host understands. */
export const CLOUDFLARE_ONLY_FILES = Object.freeze(["_worker.js", "_headers", "_redirects"]);

export function buildVercelOutput({ source, dest }) {
  const from = resolve(source);
  const to = resolve(dest);
  if (!existsSync(join(from, "index.html"))) {
    throw new Error(`no static shell at ${from}: build it first (index.html is missing)`);
  }
  if (to === from || to.startsWith(from + sep) || from.startsWith(to + sep)) {
    throw new Error("the Vercel output directory must not contain or sit inside the source");
  }
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  cpSync(from, to, {
    recursive: true,
    filter: (path) => {
      const rel = relative(from, path);
      return !CLOUDFLARE_ONLY_FILES.includes(rel);
    },
  });
  return listFiles(to);
}

function listFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

function argValue(args, name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : (args[index + 1] ?? "");
}

function main(args) {
  const source = argValue(args, "--source", "dist/static-shell/public");
  const dest = argValue(args, "--dest", "dist/vercel");
  if (source === "" || dest === "") {
    console.error("FAIL: --source and --dest need a directory");
    process.exit(1);
  }
  const files = buildVercelOutput({ source, dest });
  const bytes = files.reduce((sum, file) => sum + statSync(join(resolve(dest), file)).size, 0);
  console.log(`OK: Vercel output ${dest}: ${files.length} files, ${bytes} bytes`);
}

const invokedDirectly =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main(process.argv.slice(2));
