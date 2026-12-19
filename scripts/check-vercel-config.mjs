#!/usr/bin/env node
/**
 * Vercel hosting config check (overhaul/10-web.md W2).
 *
 * `vercel.json` cannot import the security-header source, so this is the single place
 * that keeps the two from drifting. It reads `apps/web/server/security-headers.ts`
 * directly (Node strips the types) and asserts that:
 * - the build runs workspace dependencies before the static shell (clean-build order),
 *   and the Vercel path never produces Cloudflare files;
 * - `vercel.json` sends exactly the security headers the served web server sends, with
 *   the Hobby/region/framework settings the owner approved, no secrets, no analytics;
 * - the SPA rewrite never swallows `/api/*`, `/assets/*` or `/_serverFn/*`;
 * - the functions named in `vercel.json` exist, and the staging workflow builds
 *   workspace dependencies before the static build;
 * - optionally (`--output <dir>`), a built Vercel output has no Cloudflare files and no
 *   external script/style/font references.
 *
 * Usage:
 *   node scripts/check-vercel-config.mjs
 *   node scripts/check-vercel-config.mjs --output apps/web/dist/vercel
 *
 * Exit code 0 means every check holds; 1 prints each defect. No network call is made.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CLOUDFLARE_ONLY_FILES } from "./build-vercel-output.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const EXPECTED = Object.freeze({
  buildCommand: "pnpm run build:vercel",
  outputDirectory: "apps/web/dist/vercel",
  region: "cle1",
  authFunction: "api/auth/[action].ts",
  notFoundFunction: "api/not-found.ts",
});

const FORBIDDEN_NAMES = [
  /SERVICE_ROLE/i,
  /RESEND/i,
  /SMTP_PASS/i,
  /ACCESS_TOKEN/i,
  /VERCEL_TOKEN/i,
  /speed-?insights/i,
  /analytics/i,
];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function headerMap(entry) {
  return Object.fromEntries((entry?.headers ?? []).map(({ key, value }) => [key, value]));
}

/** `vercel.json` headers, rewrites, build and runtime settings. */
export function vercelConfigDefects(config, text, expectedHeaders) {
  const defects = [];
  if (config.framework !== null) defects.push('vercel.json: "framework" must be null');
  if (config.buildCommand !== EXPECTED.buildCommand)
    defects.push(`vercel.json: buildCommand must be "${EXPECTED.buildCommand}"`);
  if (config.outputDirectory !== EXPECTED.outputDirectory)
    defects.push(`vercel.json: outputDirectory must be "${EXPECTED.outputDirectory}"`);
  if (JSON.stringify(config.regions) !== JSON.stringify([EXPECTED.region]))
    defects.push(`vercel.json: regions must be ["${EXPECTED.region}"]`);
  if (config.env !== undefined || config.build?.env !== undefined)
    defects.push("vercel.json: env belongs in the Vercel project settings, never in the file");
  for (const pattern of FORBIDDEN_NAMES) {
    if (pattern.test(text)) defects.push(`vercel.json: mentions ${pattern} (not allowed)`);
  }
  if (/https?:\/\/(?!openapi\.vercel\.sh\/)/i.test(text))
    defects.push("vercel.json: no external origin may be named (CSP uses scheme sources only)");
  for (const name of [EXPECTED.authFunction, EXPECTED.notFoundFunction]) {
    if (config.functions?.[name] === undefined)
      defects.push(`vercel.json: functions must configure ${name}`);
  }

  const all = headerMap(config.headers?.find((entry) => entry.source === "/(.*)"));
  for (const [key, value] of Object.entries(expectedHeaders)) {
    if (all[key] !== value)
      defects.push(`vercel.json: header ${key} differs from security-headers.ts (https)`);
  }
  for (const key of Object.keys(all)) {
    if (!(key in expectedHeaders))
      defects.push(`vercel.json: header ${key} is not in security-headers.ts`);
  }
  const bySource = (source) => headerMap(config.headers?.find((entry) => entry.source === source));
  if (!/immutable/.test(bySource("/assets/(.*)")["Cache-Control"] ?? ""))
    defects.push("vercel.json: /assets/* must be cached immutable");
  for (const source of ["/", "/(index.html|sw.js|theme-boot.js)"]) {
    const value = bySource(source)["Cache-Control"] ?? "";
    if (!/max-age=0/.test(value) || /immutable/.test(value))
      defects.push(`vercel.json: ${source} must revalidate on every load`);
  }

  const rewrites = config.rewrites ?? [];
  const serverFn = rewrites.find((rewrite) => rewrite.source.startsWith("/_serverFn"));
  if (serverFn?.destination !== "/api/not-found")
    defects.push("vercel.json: /_serverFn/* must rewrite to /api/not-found");
  const shell = rewrites.find((rewrite) => rewrite.destination === "/index.html");
  if (shell === undefined) {
    defects.push("vercel.json: no SPA rewrite to /index.html");
  } else if (rewrites.indexOf(shell) < rewrites.indexOf(serverFn)) {
    defects.push("vercel.json: the /_serverFn rewrite must come before the SPA rewrite");
  } else {
    const pattern = /^\/:path\((.*)\)$/.exec(shell.source)?.[1];
    if (pattern === undefined) {
      defects.push("vercel.json: the SPA rewrite source must be /:path(<regex>)");
    } else {
      const matcher = new RegExp(`^${pattern}$`);
      for (const [path, shouldServeShell] of [
        ["library", true],
        ["manga/abc/chapter/1", true],
        ["api/auth/verify", false],
        ["api", false],
        ["assets", false],
        ["_serverFn", false],
        ["api/anything", false],
        ["assets/missing.js", false],
        ["_serverFn/x", false],
      ]) {
        if (matcher.test(path) !== shouldServeShell)
          defects.push(
            `vercel.json: the SPA rewrite ${shouldServeShell ? "must" : "must not"} match /${path}`,
          );
      }
    }
  }
  return defects;
}

/** Build order and Cloudflare isolation across the package scripts and workflows. */
export function pipelineDefects({
  rootScripts,
  nodeEngine,
  packageType,
  viteConfig,
  webScripts,
  stagingWorkflow,
  vercelIgnore,
}) {
  const defects = [];
  if (packageType !== "module")
    defects.push(
      'package.json "type" must be "module": Vercel transpiles api/*.ts as ESM and Node would load the .js function files as CommonJS',
    );
  const build = rootScripts["build:vercel"] ?? "";
  const deps = build.indexOf("turbo run build --filter='@app/web^...'");
  const shell = build.indexOf("@app/web run build:vercel-static");
  if (deps === -1 || shell === -1 || deps > shell)
    defects.push("package.json build:vercel must build @app/web^... dependencies, then the shell");
  const staticShell = webScripts["build:vercel-static"] ?? "";
  if (!staticShell.includes("--profile web-served"))
    defects.push("apps/web build:vercel-static must preflight the web-served profile");
  if (!staticShell.includes("build-vercel-output.mjs"))
    defects.push("apps/web build:vercel-static must assemble the output with build-vercel-output");
  if (/build-pages|--write-static|wrangler/.test(staticShell))
    defects.push("apps/web build:vercel-static must not produce Cloudflare files");
  if (nodeEngine !== "24.x")
    defects.push(
      "package.json engines.node must be exactly 24.x (a range makes Vercel warn about automatic major upgrades)",
    );

  // Nitro picks its `vercel` preset when the host sets VERCEL=1, which skips
  // dist/static-shell/public; the static-shell build must pin a preset.
  if (!/staticShell\s*\?[^]*?preset:\s*'node-server'/.test(viteConfig ?? ""))
    defects.push("apps/web/vite.config.ts must pin the Nitro preset for the static-shell build");

  const lines = stagingWorkflow.split("\n");
  const index = (needle) => lines.findIndex((line) => line.includes(needle));
  const depsStep = index("turbo run build --filter='@app/web^...'");
  const staticStep = index("run build:web-static");
  if (depsStep === -1) defects.push("web-staging.yml must build the workspace dependencies");
  else if (staticStep !== -1 && depsStep > staticStep)
    defects.push("web-staging.yml must build the workspace dependencies before the static build");
  if (!/^\.vercel$/m.test(vercelIgnore)) defects.push(".vercelignore must exclude .vercel");
  if (
    !/VERCEL:\s*["']?1["']?/.test(stagingWorkflow) ||
    !/check-vercel-config\.mjs\s+--output/.test(stagingWorkflow)
  )
    defects.push(
      "web-staging.yml must rebuild with VERCEL=1 and check the Vercel output (Nitro preset regression)",
    );
  return defects;
}

/** A built Vercel output: static assets only. */
export function outputDefects(directory) {
  const defects = [];
  for (const name of ["index.html", "theme-boot.js"]) {
    if (!existsSync(join(directory, name))) defects.push(`${directory}: ${name} is missing`);
  }
  for (const name of CLOUDFLARE_ONLY_FILES) {
    if (existsSync(join(directory, name))) defects.push(`${directory}: ${name} must not ship`);
  }
  if (existsSync(join(directory, "index.html"))) {
    const html = readFileSync(join(directory, "index.html"), "utf8");
    const external = /<(?:script|link)\b[^>]*(?:src|href)="(?:https?:)?\/\/[^"]+"/i.exec(html);
    if (external !== null) defects.push(`${directory}: external asset reference ${external[0]}`);
  }
  if (existsSync(directory)) {
    const css = readdirSync(directory, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".css"));
    for (const name of css) {
      if (
        /@import\s+(?:url\()?["']?https?:|url\(["']?https?:\/\/fonts\./i.test(
          readFileSync(join(directory, name), "utf8"),
        )
      )
        defects.push(`${directory}/${name}: loads an external stylesheet or font`);
    }
  }
  return defects;
}

export async function loadExpectedHeaders() {
  const { buildSecurityHeaders } = await import(
    pathToFileURL(join(repoRoot, "apps/web/server/security-headers.ts")).href
  );
  return buildSecurityHeaders("https", {});
}

export async function collectDefects(output) {
  const text = readFileSync(join(repoRoot, "vercel.json"), "utf8");
  const config = JSON.parse(text);
  const root = readJson(join(repoRoot, "package.json"));
  const defects = [
    ...vercelConfigDefects(config, text, await loadExpectedHeaders()),
    ...pipelineDefects({
      rootScripts: root.scripts,
      nodeEngine: root.engines?.node,
      packageType: root.type,
      webScripts: readJson(join(repoRoot, "apps/web/package.json")).scripts,
      viteConfig: readFileSync(join(repoRoot, "apps/web/vite.config.ts"), "utf8"),
      stagingWorkflow: readFileSync(join(repoRoot, ".github/workflows/web-staging.yml"), "utf8"),
      vercelIgnore: readFileSync(join(repoRoot, ".vercelignore"), "utf8"),
    }),
  ];
  for (const name of [EXPECTED.authFunction, EXPECTED.notFoundFunction]) {
    if (!existsSync(join(repoRoot, name))) defects.push(`${name} does not exist`);
  }
  if (output !== undefined) defects.push(...outputDefects(resolve(output)));
  return defects;
}

async function main(args) {
  const index = args.indexOf("--output");
  const defects = await collectDefects(index === -1 ? undefined : (args[index + 1] ?? ""));
  if (defects.length > 0) {
    console.error(`FAIL: Vercel config\n${defects.map((line) => `  - ${line}`).join("\n")}`);
    process.exit(1);
  }
  console.log("OK: Vercel config matches the served-web security headers and build pipeline");
}

const invokedDirectly =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) await main(process.argv.slice(2));
