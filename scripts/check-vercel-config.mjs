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
 *   the Hobby/region/framework settings the owner approved, no secrets, no analytics, and
 *   `git.deploymentEnabled.main: false` so pushes to main never auto-deploy production
 *   (branch and PR previews stay on; CLI `--prod` prebuilt deploys are unaffected);
 * - the SPA rewrite never swallows `/api/*`, `/assets/*` or `/_serverFn/*`;
 * - the functions named in `vercel.json` exist, and the staging workflow builds
 *   workspace dependencies before the static build;
 * - the nightly `web-nightly` job and the explicit `web-release.yml` deploy use the pinned
 *   prebuilt Vercel CLI flow in order (pull, build, check output, deploy `--prebuilt --prod`,
 *   probe), hold read-only permissions and require green CI on main; the shared probe
 *   script covers the shell, headers, 404s, the `/_serverFn` no-store 404 and the broker's
 *   CSRF refusal;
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

/** What an installed app needs besides the shell (#765). */
export const INSTALL_FILES = Object.freeze([
  "manifest.webmanifest",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
]);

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
  const deploymentEnabled = config.git?.deploymentEnabled;
  if (
    typeof deploymentEnabled !== "object" ||
    deploymentEnabled === null ||
    Array.isArray(deploymentEnabled)
  ) {
    defects.push(
      "vercel.json: git.deploymentEnabled must be an object with main: false (a boolean also disables PR and branch previews)",
    );
  } else {
    if (deploymentEnabled.main !== false)
      defects.push(
        "vercel.json: git.deploymentEnabled.main must be false so pushes to main do not auto-deploy production",
      );
    for (const [branch, value] of Object.entries(deploymentEnabled)) {
      if (branch !== "main" && value !== true)
        defects.push(
          `vercel.json: git.deploymentEnabled.${branch} must stay true so branch and PR previews still deploy`,
        );
    }
  }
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
  if (bySource("/manifest.webmanifest")["Content-Type"] !== "application/manifest+json")
    defects.push("vercel.json: /manifest.webmanifest must be served as application/manifest+json");
  for (const source of ["/", "/(index.html|sw.js|theme-boot.js)", "/manifest.webmanifest"]) {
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

function jobBlock(workflow, jobName) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line === `  ${jobName}:`);
  if (start === -1) return undefined;
  const end = lines.findIndex(
    (line, index) => index > start && /^  [A-Za-z0-9_-]+:\s*$/.test(line),
  );
  return lines.slice(start, end === -1 ? lines.length : end).join("\n");
}

function orderedDefects(defects, label, block, markers) {
  let previous = -1;
  for (const marker of markers) {
    const index = block.indexOf(marker);
    if (index === -1) continue;
    if (index < previous)
      defects.push(`${label} must run ${marker} after the previous deploy step`);
    previous = Math.max(previous, index);
  }
}

/** Shared prebuilt deploy job checks: env names, preflight, pinned CLI order and probe. */
function webDeployJobDefects(defects, label, block, { projectVar, urlVar, channel }) {
  const required = [
    "VERCEL_ORG_ID: ${{ vars.VERCEL_ORG_ID }}",
    `VERCEL_PROJECT_ID: \${{ vars.${projectVar} }}`,
    "VERCEL_TOKEN: ${{ secrets.VERCEL_TOKEN }}",
    `vars.${urlVar}`,
    "VERCEL_TOKEN (Actions secret)",
    "VERCEL_ORG_ID (Actions variable)",
    `${projectVar} (Actions variable)`,
    `${urlVar} (Actions variable)`,
    "Missing required web deploy config",
    "persist-credentials: false",
    "node-version: 24",
    "cache: pnpm",
    "pnpm/action-setup@",
    "pnpm install --frozen-lockfile",
    "vercel@63.1.2 pull --yes --environment=production",
    "vercel@63.1.2 build --prod",
    "check-vercel-config.mjs --output apps/web/dist/vercel",
    "vercel@63.1.2 deploy --prebuilt --prod",
    "probe-vercel-web.sh",
  ];
  for (const needle of required) {
    if (!block.includes(needle)) defects.push(`${label} must include ${needle}`);
  }
  // The step env wins over the pulled Vercel project env, so the channel cannot drift there.
  // It must sit on the build step itself, and nothing else in the job may name another one.
  const buildStep = block
    .split(/^\s*- (?=name:|id:|uses:|run:)/m)
    .find((step) => step.includes("vercel@63.1.2 build --prod"));
  const named = [...block.matchAll(/MANGAVERSE_CHANNEL\s*[:=]\s*(\S+)/g)].map((match) => match[1]);
  if (
    !new RegExp(`^\\s*MANGAVERSE_CHANNEL: ${channel}$`, "m").test(buildStep ?? "") ||
    named.some((value) => value !== channel)
  )
    defects.push(`${label} must build with MANGAVERSE_CHANNEL: ${channel}`);
  if (!/^\s*permissions:/m.test(block) || !block.includes("contents: read"))
    defects.push(`${label} must declare permissions contents: read`);
  if (/contents:\s*write|id-token:\s*write/.test(block))
    defects.push(`${label} must not hold write permissions`);
  if (/secrets\.(?!VERCEL_TOKEN)/.test(block))
    defects.push(`${label} may read only the VERCEL_TOKEN secret`);
  orderedDefects(defects, label, block, [
    "persist-credentials: false",
    "Missing required web deploy config",
    "pnpm install --frozen-lockfile",
    "vercel@63.1.2 pull --yes --environment=production",
    "vercel@63.1.2 build --prod",
    "check-vercel-config.mjs --output apps/web/dist/vercel",
    "vercel@63.1.2 deploy --prebuilt --prod",
    "probe-vercel-web.sh",
  ]);
}

/** Build order and Cloudflare isolation across the package scripts and workflows. */
export function pipelineDefects({
  rootScripts,
  nodeEngine,
  packageType,
  viteConfig,
  webScripts,
  stagingWorkflow,
  nightlyWorkflow = "",
  webReleaseWorkflow = "",
  probeScript = "",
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
  if (
    !/entryBudget\s*\(/.test(viteConfig ?? "") ||
    /staticShell\s*\?\s*\[[^\]]*\]\s*:\s*\[[^\]]*entryBudget/.test(viteConfig ?? "")
  )
    defects.push(
      "apps/web/vite.config.ts must run entryBudget on the static-shell web build (build:vercel-static)",
    );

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

  const probe = probeScript ?? "";
  for (const needle of [
    "curl",
    "/library",
    "default-src",
    "max-age=",
    "/assets/missing.js",
    "/manifest.webmanifest",
    "/_serverFn/x",
    "/api/auth/refresh",
    "404",
    "403",
    "no-store",
  ]) {
    if (!probe.includes(needle)) defects.push(`scripts/probe-vercel-web.sh must cover ${needle}`);
  }

  const nightlyJob = jobBlock(nightlyWorkflow, "web-nightly");
  if (nightlyJob === undefined) {
    defects.push("nightly.yml must define the web-nightly job");
  } else {
    if (!/\bneeds:\s*prepare\b/.test(nightlyJob))
      defects.push("nightly.yml web-nightly must need prepare (the nightly skip decision)");
    if (!nightlyJob.includes("github.ref == 'refs/heads/main'"))
      defects.push("nightly.yml web-nightly must run only from main");
    if (!nightlyJob.includes("needs.prepare.outputs.skip != 'true'"))
      defects.push("nightly.yml web-nightly must honor the prepare skip output");
    if (!/timeout-minutes:\s*25\b/.test(nightlyJob))
      defects.push("nightly.yml web-nightly must set timeout-minutes: 25");
    if (
      !nightlyJob.includes("actions/workflows/ci.yml/runs") ||
      !nightlyJob.includes("event=push") ||
      !nightlyJob.includes("branch=main")
    )
      defects.push("nightly.yml web-nightly must require a green CI push run on main");
    const setVersion = nightlyJob.indexOf("NIGHTLY_VERSION: ${{ needs.prepare.outputs.version }}");
    const buildAt = nightlyJob.indexOf("vercel@63.1.2 build --prod");
    const assignsVersion = nightlyJob
      .slice(Math.max(setVersion, 0), buildAt)
      .includes("j.version=process.env.NIGHTLY_VERSION");
    if (setVersion === -1 || setVersion > buildAt || !assignsVersion)
      defects.push("nightly.yml web-nightly must set the nightly version before the build");
    webDeployJobDefects(defects, "nightly.yml web-nightly", nightlyJob, {
      projectVar: "VERCEL_PROJECT_ID_WEB_NIGHTLY",
      urlVar: "WEB_NIGHTLY_URL",
      channel: "nightly",
    });
  }

  const releaseVerify = jobBlock(webReleaseWorkflow, "verify");
  if (releaseVerify === undefined) {
    defects.push("web-release.yml must define a verify job");
  } else {
    if (!releaseVerify.includes("fetch-depth: 0"))
      defects.push("web-release.yml verify must check out full history for ancestry");
    if (!releaseVerify.includes("merge-base --is-ancestor"))
      defects.push(
        "web-release.yml verify must require the commit to be reachable from origin/main",
      );
    if (
      !releaseVerify.includes("actions/workflows/ci.yml/runs") ||
      !releaseVerify.includes("event=push") ||
      !releaseVerify.includes("branch=main")
    )
      defects.push("web-release.yml verify must require a green CI push run on main");
    if (
      !releaseVerify.includes("scripts/web-release-version.mjs") ||
      !releaseVerify.includes("version: ${{ steps.verify.outputs.version }}")
    )
      defects.push("web-release.yml verify must resolve and expose the web release version");
    if (/secrets\./.test(releaseVerify))
      defects.push("web-release.yml verify must not read secrets");
    if (/contents:\s*write|id-token:\s*write/.test(releaseVerify))
      defects.push("web-release.yml verify must not hold write permissions");
  }

  const releaseDeploy = jobBlock(webReleaseWorkflow, "deploy");
  if (releaseDeploy === undefined) {
    defects.push("web-release.yml must define a deploy job");
  } else {
    if (!/\bneeds:\s*verify\b/.test(releaseDeploy))
      defects.push("web-release.yml deploy must need verify");
    if (!releaseDeploy.includes("needs.verify.outputs.sha"))
      defects.push("web-release.yml deploy must check out the verified commit");
    const setVersion = releaseDeploy.indexOf(
      "WEB_RELEASE_VERSION: ${{ needs.verify.outputs.version }}",
    );
    const buildAt = releaseDeploy.indexOf("vercel@63.1.2 build --prod");
    const assignsVersion = releaseDeploy
      .slice(Math.max(setVersion, 0), buildAt)
      .includes("j.version=process.env.WEB_RELEASE_VERSION");
    if (setVersion === -1 || setVersion > buildAt || !assignsVersion)
      defects.push("web-release.yml deploy must set WEB_RELEASE_VERSION before the build");
    webDeployJobDefects(defects, "web-release.yml deploy", releaseDeploy, {
      projectVar: "VERCEL_PROJECT_ID_WEB",
      urlVar: "WEB_PROD_URL",
      channel: "stable",
    });
  }

  for (const needle of [
    "push:",
    "tags:",
    '"v*"',
    '"!v*-nightly.*"',
    "workflow_dispatch:",
    "default: main",
  ]) {
    if (!webReleaseWorkflow.includes(needle))
      defects.push(`web-release.yml must include ${needle} (release tags + manual promotion)`);
  }
  if (
    !/concurrency:\s*\n\s*group:\s*web-release\s*\n\s*cancel-in-progress:\s*false/.test(
      webReleaseWorkflow,
    )
  )
    defects.push(
      "web-release.yml must serialize production deploys (concurrency group web-release, cancel-in-progress: false)",
    );
  if (/contents:\s*write|id-token:\s*write/.test(webReleaseWorkflow))
    defects.push("web-release.yml must not hold write permissions");
  if (/gh release|actions\/attest|electron-builder/.test(webReleaseWorkflow))
    defects.push(
      "web-release.yml must not build or publish desktop artifacts (release.yml owns that)",
    );
  return defects;
}

/** A built Vercel output: static assets only. */
export function outputDefects(directory) {
  const defects = [];
  // A missing manifest or icon would be answered by the SPA rewrite with the shell and a 200.
  for (const name of ["index.html", "theme-boot.js", ...INSTALL_FILES]) {
    if (!existsSync(join(directory, name))) defects.push(`${directory}: ${name} is missing`);
  }
  for (const name of CLOUDFLARE_ONLY_FILES) {
    if (existsSync(join(directory, name))) defects.push(`${directory}: ${name} must not ship`);
  }
  if (existsSync(join(directory, "sw.js"))) {
    const sw = readFileSync(join(directory, "sw.js"), "utf8");
    if (!/^\/\* mangaverse-build: [^\r\n]+ \*\/\r?\n/.test(sw))
      defects.push(`${directory}/sw.js: missing build version stamp`);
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
  const readOptional = (relative) => {
    const path = join(repoRoot, relative);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  const defects = [
    ...vercelConfigDefects(config, text, await loadExpectedHeaders()),
    ...pipelineDefects({
      rootScripts: root.scripts,
      nodeEngine: root.engines?.node,
      packageType: root.type,
      webScripts: readJson(join(repoRoot, "apps/web/package.json")).scripts,
      viteConfig: readFileSync(join(repoRoot, "apps/web/vite.config.ts"), "utf8"),
      stagingWorkflow: readFileSync(join(repoRoot, ".github/workflows/web-staging.yml"), "utf8"),
      nightlyWorkflow: readOptional(".github/workflows/nightly.yml"),
      webReleaseWorkflow: readOptional(".github/workflows/web-release.yml"),
      probeScript: readOptional("scripts/probe-vercel-web.sh"),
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
