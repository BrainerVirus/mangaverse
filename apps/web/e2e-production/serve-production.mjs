#!/usr/bin/env node
/**
 * Production E2E server entry (#499).
 *
 * The served bundle must be built with the sync/gateway env inlined, because Vite
 * bakes `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `GATEWAY_URL` at build time. A turbo
 * cache restore from an env-less task (for example `@app/desktop`'s `^build` edge
 * during `workit check test`) can otherwise leave `apps/web/.output` with sync
 * compiled out, and the old `E2E_WEB_SERVER_COMMAND=pnpm start` path served it
 * silently: the specs then failed on a missing sign-in form for environment
 * reasons (#492).
 *
 * So this entry owns both halves:
 *
 * 1. When it owns the build (the local default), it builds `@app/web` and its
 *    dependencies through turbo with the E2E env pinned, so turbo can only ever
 *    restore the env-ful cache entry (the env is part of the task hash).
 * 2. It always preflights the built artifact and fails fast with the env named in
 *    the error if sync is not compiled in, before a server is started.
 *
 * `E2E_SKIP_BUILD=1` (CI downloads the prebuilt artifact) or a custom
 * `E2E_WEB_SERVER_COMMAND` (documented manual runs) skip step 1 but never step 2.
 *
 * The server never outlives the run: see exit-with-runner.mjs.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exitIfRunnerGone } from "./exit-with-runner.mjs";

const webDir = resolve(import.meta.dirname, "..");
const repoRoot = resolve(webDir, "../..");
const outputDir = join(webDir, ".output");

// Vite inlines these exact names (apps/web/vite.config.ts `envPrefix`). The E2E
// values are the ones playwright.production.config.ts passes into this process.
const EXPECTED_ENV = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "GATEWAY_URL"];

function fail(lines) {
  console.error(`\n[e2e] ${lines[0]}`);
  for (const line of lines.slice(1)) console.error(`[e2e] ${line}`);
  console.error("");
  process.exit(1);
}

function exists(path) {
  return existsSync(path);
}

/** Concatenate the text files the served bundle carries (skip .gz/.br/.map duplicates). */
function bundleText(dir) {
  const parts = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (/\.(?:mjs|cjs|js|html|json|css)$/.test(entry.name)) {
        parts.push(readFileSync(path, "utf8"));
      }
    }
  };
  walk(dir);
  return parts.join("\n");
}

const hasCustomServer = process.env.E2E_WEB_SERVER_COMMAND !== undefined;
const skipBuild = process.env.E2E_SKIP_BUILD === "1" || hasCustomServer;

if (!skipBuild) {
  console.log("[e2e] building @app/web with the E2E sync/gateway env pinned");
  try {
    // `pkg...` is the package and its workspace dependencies. Turbo hashes the
    // declared env, so this can never restore the env-less `@app/web#build` entry.
    execFileSync("pnpm", ["exec", "turbo", "run", "build", "--filter=@app/web..."], {
      cwd: repoRoot,
      stdio: "inherit",
      env: process.env,
      // pnpm is a .cmd shim on Windows; elsewhere it spawns directly.
      shell: process.platform === "win32",
    });
  } catch {
    fail([
      "the production web build failed",
      "Fix the build error above; the E2E server was not started.",
    ]);
  }
}

if (!exists(join(outputDir, "server", "index.mjs"))) {
  fail([
    "no production web build at apps/web/.output",
    skipBuild
      ? "E2E_SKIP_BUILD or E2E_WEB_SERVER_COMMAND skips the build: build it first (CI downloads the web-output artifact) or unset them so the config builds it."
      : "The build reported success but wrote no .output/server/index.mjs.",
  ]);
}

const text = bundleText(outputDir);
const missing = EXPECTED_ENV.filter((name) => {
  const value = process.env[name]?.trim();
  return value === undefined || value.length === 0 || !text.includes(value);
});
if (missing.length > 0) {
  const details = missing.map((name) => {
    const value = process.env[name]?.trim();
    return value ? `${name}="${value}" is not in the bundle` : `${name} is unset`;
  });
  fail([
    `the production bundle is not sync-enabled: ${details.join("; ")}.`,
    "The build was made without the E2E sync/gateway env — a turbo cache restore",
    "from an env-less task (e.g. @app/desktop ^build) or a plain pnpm build. Vite",
    "inlines these at build time, so runtime env cannot add them.",
    "Re-run through playwright.production.config.ts, which pins",
    `${EXPECTED_ENV.join(", ")} for the build.`,
  ]);
}

console.log("[e2e] preflight ok: sync/gateway env is compiled into the bundle");

// The build blocks this process, so a run killed meanwhile is only noticed here.
exitIfRunnerGone();

const options = {
  cwd: webDir,
  stdio: "inherit",
  // Preloaded into the server, and into each Node process of a custom command. The process group
  // stays Playwright's: it kills that group at the end of a run.
  env: {
    ...process.env,
    NODE_OPTIONS:
      `${process.env.NODE_OPTIONS ?? ""} --import=${new URL("exit-with-runner.mjs", import.meta.url).href}`.trim(),
  },
};
// Without a shell in between, a signal reaches the server itself. A custom command is a full
// command line (`pnpm start`), so it needs one.
const server = hasCustomServer
  ? spawn(process.env.E2E_WEB_SERVER_COMMAND, { ...options, shell: true })
  : spawn(process.execPath, [join(outputDir, "server", "index.mjs")], options);

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("error", (error) => {
  fail([`failed to start the production server: ${error.message}`]);
});
server.on("exit", (code, signal) => {
  process.exit(code ?? (signal === null ? 1 : 0));
});
