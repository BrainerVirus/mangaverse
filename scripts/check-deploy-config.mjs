#!/usr/bin/env node
/**
 * Deploy-profile preflight (S0, Astra proposal `platform-wave1`).
 *
 * The app has four build profiles, and each one has a different contract for the public
 * Supabase config. Vite inlines `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `GATEWAY_URL` at
 * build time, so a build made without them compiles the account gate and sync out
 * silently: the served site would look like a local-only app, and a packaged desktop app
 * would have a renderer with no account while its data host still had a project. This
 * module is the single place that names the profiles and decides whether a build's
 * environment is acceptable; `bundle-main.mjs`, `build.mjs`, the web build script and the
 * workflows all call it.
 *
 * Profiles:
 * - `desktop-release`: the packaged app. Both values are required and baked into both
 *   processes, so the renderer and the data host name the same project. A launch-time
 *   override is refused by `data-host-process.ts`.
 * - `desktop-local`: a local/offline desktop build with no sync. Neither value may be
 *   set; the app opens local-first with sync unavailable.
 * - `web-served`: a served web build. Both values are required: a published site must not
 *   silently lose its account gate. The gateway is optional (off is valid for gated
 *   staging); when on it must be one HTTPS origin that is not the Supabase project origin.
 * - `test`: E2E/fixture builds. Both values are required, but loopback and `.test` hosts
 *   may use http.
 *
 * Inference when `MANGAVERSE_PROFILE` is unset: a static-shell build (the Electron
 * renderer) with both values is `desktop-release`, without them `desktop-local`; every
 * other build is `web-served`. An explicit value always wins, so a half-configured
 * environment can never be inferred into a passing profile by accident.
 *
 * Usage:
 *   node scripts/check-deploy-config.mjs                 # validate the env profile
 *   node scripts/check-deploy-config.mjs --profile web-served
 *   node scripts/check-deploy-config.mjs --profile desktop-release --dist apps/desktop/dist
 *   node scripts/check-deploy-config.mjs --profile web-served --static-dir apps/web/dist/static-shell/public
 *   node scripts/check-deploy-config.mjs --profile web-served --write-static apps/web/dist/static-shell/public
 *   node scripts/check-deploy-config.mjs --otp            # in-repo OTP policy/template/UI copy
 *   node scripts/check-deploy-config.mjs --self-test      # the checker's own fixture matrix
 *
 * Exit code 0 means the profile contract holds; 1 means it does not, and every line names
 * the exact defect. No network call is made.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { jsoncToJson } from "./sync/supabase-config.mjs";

export const PROFILE_NAMES = Object.freeze([
  "desktop-release",
  "desktop-local",
  "web-served",
  "test",
]);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The OTP policy the sign-in form promises: six digits, ten minutes. */
export const OTP_LENGTH = 6;
export const OTP_EXPIRY_SECONDS = 600;
export const OTP_EXPIRY_LABEL = "10 minutes";

/** Hosts allowed to use plain http: local development and E2E fixtures only. */
function isLocalOrTestHost(hostname) {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost") ||
    host.endsWith(".test") ||
    host.endsWith(".e2e.test")
  );
}

/** A parsed http(s) URL, or null when the value is not one. */
export function parseHttpUrl(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

/** The deploy-relevant values from an environment map. */
export function readDeployEnv(env = process.env) {
  return {
    explicitProfile: (env.MANGAVERSE_PROFILE ?? "").trim(),
    staticShell: (env.MANGAVERSE_STATIC_SHELL ?? "").trim() === "1",
    supabaseUrl: (env.SUPABASE_URL ?? "").trim(),
    anonKey: (env.SUPABASE_ANON_KEY ?? "").trim(),
    gatewayUrl: (env.GATEWAY_URL ?? "").trim(),
    channel: resolveChannel(env.MANGAVERSE_CHANNEL),
  };
}

/** The web channel a build runs in. Anything but `nightly` is stable, as in vite.config.ts. */
export function resolveChannel(value) {
  return (value ?? "").trim() === "nightly" ? "nightly" : "stable";
}

/** The profile this build runs under, explicit or inferred. */
export function resolveDeployProfile(config) {
  if (config.explicitProfile !== "") return config.explicitProfile;
  if (config.staticShell) {
    if (config.supabaseUrl === "" || config.anonKey === "") return "desktop-local";
    // A static shell pointed at a loopback/.test host is the Electron E2E build: it may
    // let the launch env point the data host at its own stub.
    const url = parseHttpUrl(config.supabaseUrl);
    return url !== null && isLocalOrTestHost(url.hostname) ? "test" : "desktop-release";
  }
  return "web-served";
}

function requiresSupabaseConfig(profile) {
  return profile === "desktop-release" || profile === "web-served" || profile === "test";
}

function originOf(url) {
  return url.origin.toLowerCase();
}

/** Every way `config` breaks `profile`'s contract, each named exactly. */
export function deployConfigDefects(profile, config) {
  const defects = [];
  if (!PROFILE_NAMES.includes(profile)) {
    defects.push(`unknown profile "${profile}" (expected ${PROFILE_NAMES.join(", ")})`);
    return defects;
  }

  const hasUrl = config.supabaseUrl !== "";
  const hasKey = config.anonKey !== "";
  const missing = !hasUrl && !hasKey;

  if (hasUrl !== hasKey) {
    defects.push(
      `${hasUrl ? "SUPABASE_ANON_KEY" : "SUPABASE_URL"} is missing while ${
        hasUrl ? "SUPABASE_URL" : "SUPABASE_ANON_KEY"
      } is set: a half-configured build disables sync in one process while the other keeps it`,
    );
  }
  if (!missing && profile === "desktop-local") {
    defects.push(
      "profile desktop-local bakes no sync config; unset SUPABASE_URL/SUPABASE_ANON_KEY, or build desktop-release",
    );
  }
  if (missing && requiresSupabaseConfig(profile)) {
    defects.push(`profile ${profile} requires SUPABASE_URL and SUPABASE_ANON_KEY`);
  }

  if (hasUrl) {
    const url = parseHttpUrl(config.supabaseUrl);
    if (url === null) {
      defects.push(`SUPABASE_URL "${config.supabaseUrl}" is not an http(s) URL`);
    } else if (url.protocol === "http:" && !isLocalOrTestHost(url.hostname)) {
      defects.push(`SUPABASE_URL must be https for a public host (got "${config.supabaseUrl}")`);
    }
  }

  if (config.gatewayUrl !== "") {
    const gateway = parseHttpUrl(config.gatewayUrl);
    if (gateway === null) {
      defects.push(`GATEWAY_URL "${config.gatewayUrl}" is not an http(s) URL`);
    } else {
      if (gateway.protocol === "http:" && !isLocalOrTestHost(gateway.hostname)) {
        defects.push(`GATEWAY_URL must be https for a public host (got "${config.gatewayUrl}")`);
      }
      if (gateway.pathname !== "/" || gateway.search !== "" || gateway.hash !== "") {
        defects.push(
          `GATEWAY_URL must be a bare origin with no path, query or hash (got "${config.gatewayUrl}")`,
        );
      }
      const supabase = hasUrl ? parseHttpUrl(config.supabaseUrl) : null;
      if (supabase !== null && originOf(supabase) === originOf(gateway)) {
        defects.push(
          `GATEWAY_URL "${config.gatewayUrl}" is the Supabase project origin: the gateway must be its own deployment, not the project`,
        );
      }
    }
  }

  return defects;
}

/** Reads the text of the files a built artifact carries (skip maps and precompressed copies). */
export function artifactText(directory) {
  const parts = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (/\.(?:mjs|cjs|js|html|css)$/.test(entry.name)) {
        parts.push(readFileSync(path, "utf8"));
      }
    }
  };
  walk(directory);
  return parts.join("\n");
}

/**
 * Values the profile requires that are not present in the built artifact. A release
 * bundle or served site that lacks them was built without the env, whatever it reports.
 */
export function artifactDefects(profile, config, directory) {
  if (!requiresSupabaseConfig(profile)) return [];
  const text = artifactText(directory);
  const defects = [];
  const expected = [
    ["SUPABASE_URL", config.supabaseUrl],
    ["SUPABASE_ANON_KEY", config.anonKey],
  ];
  // The gateway is a web-only build input; a desktop bundle never carries it.
  if (profile === "web-served") expected.push(["GATEWAY_URL", config.gatewayUrl]);
  for (const [name, value] of expected) {
    if (value !== "" && !text.includes(value)) {
      defects.push(`${name}="${value}" is not in the artifact at ${directory}`);
    }
  }
  // app-channel.ts reads this mark. Without it, or with both, the store would ask for the
  // wrong catalogue channel.
  if (profile === "web-served") {
    const marks = new Set(text.match(/mangaverse-channel:(?:nightly|stable)/g));
    if (marks.size !== 1 || !marks.has(`mangaverse-channel:${config.channel}`)) {
      defects.push(
        `the artifact at ${directory} is not built for the ${config.channel} channel (found: ${[...marks].join(", ") || "no channel"})`,
      );
    }
    // The id of the developer page (`features/developer`). Checked both ways, so a renamed id
    // cannot leave the stable check looking for something that no longer exists.
    const hasDeveloperTools = text.includes("mangaverse-developer-tools");
    if (hasDeveloperTools !== (config.channel === "nightly")) {
      defects.push(
        `the artifact at ${directory} ${hasDeveloperTools ? "has" : "lacks"} the developer tools, wrong for the ${config.channel} channel`,
      );
    }
  }
  if (config.supabaseUrl === "" || config.anonKey === "") {
    defects.push(`the artifact at ${directory} cannot be verified: the build env was empty`);
  }
  return defects;
}

/**
 * The static-hosting headers for the served artifact, generated from the same policy as
 * `apps/web/server/security-headers.ts` (which only runs on the Nitro server). Cloudflare
 * Pages reads `_headers` from the output root; `_redirects` gives the client router every
 * deep link.
 */
export function staticHostingFiles(config, html = "") {
  const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(([, body]) => body.replace(/\r\n?/g, "\n"))
    .filter(Boolean)
    .map((body) => `'sha256-${createHash("sha256").update(body).digest("base64")}'`);
  const connectSources = ["'self'", "https://api.mangadex.org", "https://uploads.mangadex.org"];
  for (const value of [config.supabaseUrl, config.gatewayUrl]) {
    const url = parseHttpUrl(value);
    if (url !== null && !connectSources.includes(url.origin)) connectSources.push(url.origin);
  }
  const csp = [
    "default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...new Set(hashes)].join(" "),
    "style-src 'self' 'unsafe-inline'",
    `img-src data: blob: ${connectSources.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    "worker-src 'self'",
    "frame-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = [
    "/*",
    `  Content-Security-Policy: ${csp}`,
    "  Content-Security-Policy-Report-Only: require-trusted-types-for 'script'",
    "  X-Frame-Options: DENY",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
    "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
    "",
  ].join("\n");
  return {
    _headers: headers,
    // Cloudflare Pages: every path returns the shell; the client router owns routing.
    _redirects: "/*  /index.html  200\n",
  };
}

/** The security-headers source must still carry every directive the static file emits. */
export function staticHeaderDefects(securityHeadersSource, files) {
  const defects = [];
  const directives = files["_headers"]
    .split("\n")
    .filter((line) => line.startsWith("  ") && line.includes(": "))
    .map((line) => line.trim().slice(0, line.trim().indexOf(":")));
  for (const directive of directives) {
    if (!securityHeadersSource.includes(directive)) {
      defects.push(
        `the static _headers file emits "${directive}" but apps/web/server/security-headers.ts does not; keep the static and server policies in sync`,
      );
    }
  }
  return defects;
}

/**
 * In-repo OTP alignment: the local config, the template and the sign-in copy must all
 * promise the same six-digit, ten-minute code.
 */
export function otpAlignmentDefects({ configText, templateText, signInText }) {
  const defects = [];
  let config;
  try {
    config = JSON.parse(jsoncToJson(configText));
  } catch {
    return ["supabase/config.jsonc is not readable JSONC"];
  }

  const email = config?.auth?.email ?? {};
  if (email.otp_length !== OTP_LENGTH) {
    defects.push(
      `supabase/config.jsonc auth.email.otp_length is ${JSON.stringify(email.otp_length)}, the UI promises ${OTP_LENGTH} digits`,
    );
  }
  if (email.otp_expiry !== OTP_EXPIRY_SECONDS) {
    defects.push(
      `supabase/config.jsonc auth.email.otp_expiry is ${JSON.stringify(email.otp_expiry)}, the UI promises ${OTP_EXPIRY_LABEL} (${OTP_EXPIRY_SECONDS} s)`,
    );
  }
  const subject = email?.template?.magic_link?.subject;
  if (typeof subject !== "string" || subject.trim() === "") {
    defects.push("supabase/config.jsonc has no auth.email.template.magic_link.subject");
  }

  if (!templateText.includes("{{ .Token }}")) {
    defects.push("supabase/templates/magic_link.html does not render {{ .Token }}");
  }
  if (!templateText.includes(OTP_EXPIRY_LABEL)) {
    defects.push(
      `supabase/templates/magic_link.html does not state the ${OTP_EXPIRY_LABEL} expiry`,
    );
  }
  if (!signInText.includes(`${OTP_LENGTH}-digit`)) {
    defects.push(`the sign-in form does not promise a ${OTP_LENGTH}-digit code`);
  }
  if (!signInText.includes(OTP_EXPIRY_LABEL)) {
    defects.push(`the sign-in form does not state the ${OTP_EXPIRY_LABEL} expiry`);
  }
  return defects;
}

function fail(scope, defects) {
  process.stderr.write(`FAIL: ${scope}\n`);
  for (const defect of defects) process.stderr.write(`  - ${defect}\n`);
  process.exitCode = 1;
}

function ok(message) {
  process.stdout.write(`OK: ${message}\n`);
}

function argValue(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  return value === undefined || value.startsWith("--") ? "" : value;
}

/** The fixture matrix behind `--self-test`: no filesystem, no environment. */
function selfTest() {
  const base = {
    explicitProfile: "",
    staticShell: false,
    supabaseUrl: "https://ref.supabase.co",
    anonKey: "anon",
    gatewayUrl: "",
  };
  const cases = [
    ["web-served with both values passes", "web-served", base, []],
    [
      "web-served without values fails",
      "web-served",
      { ...base, supabaseUrl: "", anonKey: "" },
      ["requires SUPABASE_URL"],
    ],
    [
      "a half-configured build fails in every profile",
      "desktop-release",
      { ...base, anonKey: "" },
      ["SUPABASE_ANON_KEY"],
    ],
    [
      "desktop-local refuses baked config",
      "desktop-local",
      base,
      ["desktop-local bakes no sync config"],
    ],
    [
      "desktop-local with nothing set passes",
      "desktop-local",
      { ...base, supabaseUrl: "", anonKey: "" },
      [],
    ],
    [
      "a public http project URL fails",
      "web-served",
      { ...base, supabaseUrl: "http://ref.supabase.co" },
      ["must be https"],
    ],
    [
      "a fixture .test host may use http",
      "test",
      { ...base, supabaseUrl: "http://supabase.e2e.test" },
      [],
    ],
    [
      "a path on the gateway fails",
      "web-served",
      { ...base, gatewayUrl: "https://gw.example.dev/fetch" },
      ["bare origin"],
    ],
    [
      "the gateway may not be the project origin",
      "web-served",
      { ...base, gatewayUrl: "https://ref.supabase.co" },
      ["Supabase project origin"],
    ],
    ["an unknown profile fails", "web", base, ["unknown profile"]],
    [
      "static shell with both values infers desktop-release",
      "",
      { ...base, staticShell: true },
      [],
    ],
    [
      "static shell with a fixture host infers test",
      "",
      { ...base, staticShell: true, supabaseUrl: "http://supabase.e2e.test" },
      [],
    ],
    [
      "static shell without values infers desktop-local",
      "",
      { ...base, staticShell: true, supabaseUrl: "", anonKey: "" },
      [],
    ],
  ];

  for (const [name, profile, config, expected] of cases) {
    const resolved = profile === "" ? resolveDeployProfile(config) : profile;
    const defects = deployConfigDefects(resolved, config);
    if (expected.length === 0) {
      assert.deepEqual(defects, [], `${name}: expected no defects, got ${defects.join("; ")}`);
    } else {
      for (const fragment of expected) {
        assert.ok(
          defects.some((defect) => defect.includes(fragment)),
          `${name}: expected a defect containing "${fragment}", got ${defects.join("; ")}`,
        );
      }
    }
  }
  for (const [value, expected] of [
    ["nightly", "nightly"],
    [" nightly ", "nightly"],
    ["stable", "stable"],
    ["nighty", "stable"],
    ["", "stable"],
    [undefined, "stable"],
  ]) {
    assert.equal(resolveChannel(value), expected, `channel ${JSON.stringify(value)}`);
  }
  ok(`self-test: ${cases.length} deploy-profile cases`);
}

function main(args) {
  if (args.includes("--self-test")) {
    selfTest();
    return;
  }

  if (args.includes("--otp")) {
    const defects = otpAlignmentDefects({
      configText: readFileSync(join(repoRoot, "supabase/config.jsonc"), "utf8"),
      templateText: readFileSync(join(repoRoot, "supabase/templates/magic_link.html"), "utf8"),
      signInText: readFileSync(
        join(repoRoot, "apps/web/app/features/sync/components/SignInForm.tsx"),
        "utf8",
      ),
    });
    if (defects.length > 0) {
      fail("in-repo OTP policy", defects);
    } else {
      ok(
        `in-repo OTP policy: ${OTP_LENGTH} digits, ${OTP_EXPIRY_LABEL}, template and UI agree (hosted read-back is a separate owner run)`,
      );
    }
    return;
  }

  const config = readDeployEnv(process.env);
  const profile = argValue(args, "--profile") || resolveDeployProfile(config);
  const defects = deployConfigDefects(profile, config);

  const distDir = argValue(args, "--dist");
  if (distDir !== undefined) {
    if (distDir === "") defects.push("--dist needs a directory");
    else defects.push(...artifactDefects(profile, config, resolve(distDir)));
  }
  const staticDir = argValue(args, "--static-dir");
  if (staticDir !== undefined) {
    if (staticDir === "") defects.push("--static-dir needs a directory");
    else defects.push(...artifactDefects(profile, config, resolve(staticDir)));
  }

  const writeStatic = argValue(args, "--write-static");
  if (writeStatic !== undefined) {
    if (writeStatic === "") {
      defects.push("--write-static needs a directory");
    } else {
      const directory = resolve(writeStatic);
      const files = staticHostingFiles(config, readFileSync(join(directory, "index.html"), "utf8"));
      for (const [name, contents] of Object.entries(files)) {
        writeFileSync(join(directory, name), contents);
      }
      defects.push(
        ...staticHeaderDefects(
          readFileSync(join(repoRoot, "apps/web/server/security-headers.ts"), "utf8"),
          files,
        ),
      );
    }
  }

  if (defects.length > 0) {
    fail(`profile ${profile}`, defects);
  } else {
    ok(`profile ${profile} is configured${config.gatewayUrl === "" ? " (gateway off)" : ""}`);
    if (profile === "web-served") {
      const requested = (process.env.MANGAVERSE_CHANNEL ?? "").trim();
      const channel = resolveChannel(requested);
      if (requested !== "" && requested !== channel) {
        process.stderr.write(
          `WARN: MANGAVERSE_CHANNEL "${requested}" is not nightly or stable; building stable\n`,
        );
      }
      ok(`web channel ${channel}`);
    }
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main(process.argv.slice(2));
