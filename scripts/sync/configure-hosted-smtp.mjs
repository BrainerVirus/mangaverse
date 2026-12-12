#!/usr/bin/env node
// Owner-side: point the hosted project's Auth mailer at Resend custom SMTP (#496).
//
// Supabase's built-in mailer allows only a handful of emails per hour, so hosted OTP
// sign-in hit `429 over_email_send_rate_limit`. This script sets, through the Management
// API (`PATCH /v1/projects/{ref}/config/auth`):
//   - smtp_host/port/user/pass for Resend (`smtp.resend.com:587`, user `resend`,
//     password = the Resend API key),
//   - smtp_admin_email (the From address, on a Resend-verified domain) and
//     smtp_sender_name `MangaVerse`,
//   - rate_limit_email_sent (default 4/hour). Enabling SMTP over the API keeps the
//     built-in 2/hour limit until this field is set explicitly,
//   - the magic-link (OTP) subject from `supabase/config.jsonc`
//     (`auth.email.template.magic_link.subject`, the local stack's own value) and body
//     from `supabase/templates/magic_link.html`, which renders `{{ .Token }}`,
//   - the OTP policy from the same config (`auth.email.otp_length`, `otp_expiry`) as
//     `mailer_otp_length` / `mailer_otp_exp`, so the hosted project's emailed code is the
//     six-digit, ten-minute code the app's sign-in form promises,
//   - external_email_enabled=true, only when it is currently false.
// Nothing else in the auth config is written. The run then reads the config back and
// fails unless every value persisted.
//
// Inputs (environment first, then the gitignored repo-root `.env.local`):
//   RESEND_API_KEY          Resend API key (the SMTP password).
//   SMTP_FROM_EMAIL         From address, or `--from <address>`. No default: it must be
//                           on a domain verified in Resend.
//   SUPABASE_URL            The project origin; the project ref is its first label.
//                           `SUPABASE_PROJECT_REF` overrides it.
//   SUPABASE_ACCESS_TOKEN   Management API token; when unset, the Supabase CLI token is
//                           read from the macOS keychain (service "Supabase CLI").
// Missing values refuse the run before any network call.
//
// Usage:
//   node scripts/sync/configure-hosted-smtp.mjs --from noreply@example.com [--rate-limit 4]
//   node scripts/sync/configure-hosted-smtp.mjs --from noreply@example.com --check
// `--config <path>` reads the subject from another config.jsonc (default
// supabase/config.jsonc); a missing or unreadable subject refuses before any call.
// `--check` only reads the config back and asserts it (no write). Output is statuses and
// safe values (host, port, From, rate limit); the key, token and password never print.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { jsoncToJson, magicLinkSubject } from "./supabase-config.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SMTP_HOST = "smtp.resend.com";
const SMTP_PORT = 587;
const SMTP_USER = "resend";
const SENDER_NAME = "MangaVerse";
const DEFAULT_RATE_LIMIT = 4;
const CONFIG_PATH = join(repoRoot, "supabase", "config.jsonc");
const TEMPLATE_PATH = join(repoRoot, "supabase", "templates", "magic_link.html");

/** Reads KEY=value pairs from a dotenv file without printing or logging anything. */
function readDotEnv(path) {
  if (!existsSync(path)) return {};
  const values = {};
  for (const rawLine of readFileSync(path, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (match === null) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  return value === undefined || value.startsWith("--") ? "" : value;
}

function fail(message) {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exit(1);
}

const fileValues = readDotEnv(join(repoRoot, ".env.local"));
const pick = (name) => {
  for (const value of [process.env[name], fileValues[name]]) {
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
};

/** The Supabase CLI keeps its token in the keychain, optionally base64-wrapped by go-keyring. */
function keychainToken() {
  if (process.platform !== "darwin") return undefined;
  try {
    const raw = execFileSync("security", ["find-generic-password", "-s", "Supabase CLI", "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const prefix = "go-keyring-base64:";
    return raw.startsWith(prefix)
      ? Buffer.from(raw.slice(prefix.length), "base64").toString()
      : raw;
  } catch {
    return undefined;
  }
}

function projectRef() {
  const explicit = pick("SUPABASE_PROJECT_REF");
  if (explicit !== undefined) return explicit;
  const url = pick("SUPABASE_URL");
  if (url === undefined) return undefined;
  const match = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(url);
  return match?.[1];
}

const checkOnly = process.argv.includes("--check");
const from = argValue("--from") ?? pick("SMTP_FROM_EMAIL");
const rateLimitArg = argValue("--rate-limit");
const rateLimit = rateLimitArg === undefined ? DEFAULT_RATE_LIMIT : Number(rateLimitArg);
const resendKey = pick("RESEND_API_KEY");
const ref = projectRef();

const missing = [];
if (!checkOnly && resendKey === undefined) missing.push("RESEND_API_KEY");
if (from === undefined || from === "") missing.push("SMTP_FROM_EMAIL (or --from)");
if (ref === undefined)
  missing.push("SUPABASE_URL (https://<ref>.supabase.co) or SUPABASE_PROJECT_REF");
if (missing.length > 0) fail(`missing ${missing.join(" + ")} (nothing was called or written).`);
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from)) fail("the From address is not an email address.");
if (!Number.isInteger(rateLimit) || rateLimit < 1) fail("--rate-limit must be a positive integer.");
const template = readFileSync(TEMPLATE_PATH, "utf8");
if (!template.includes("{{ .Token }}")) fail("magic_link.html does not render {{ .Token }}.");
const configPath = argValue("--config") || CONFIG_PATH;
const configText = existsSync(configPath) ? readFileSync(configPath, "utf8") : undefined;
const subject = configText === undefined ? undefined : magicLinkSubject(configText);
if (subject === undefined) {
  fail(
    `no auth.email.template.magic_link.subject in ${configPath} (nothing was called or written).`,
  );
}
let policy;
try {
  policy = JSON.parse(jsoncToJson(configText)).auth.email;
} catch {
  fail(`${configPath} is not readable JSONC (nothing was called or written).`);
}
const otpLength = policy?.otp_length;
const otpExpiry = policy?.otp_expiry;
if (!Number.isInteger(otpLength) || otpLength < 6 || otpLength > 10) {
  fail(`auth.email.otp_length in ${configPath} must be an integer between 6 and 10.`);
}
if (!Number.isInteger(otpExpiry) || otpExpiry < 60 || otpExpiry > 86400) {
  fail(`auth.email.otp_expiry in ${configPath} must be an integer between 60 and 86400.`);
}
process.stdout.write(`target mailer_subjects_magic_link=${JSON.stringify(subject)}\n`);
process.stdout.write(`target mailer_otp_length=${otpLength} mailer_otp_exp=${otpExpiry}\n`);

const accessToken = pick("SUPABASE_ACCESS_TOKEN") ?? keychainToken();
if (accessToken === undefined) {
  fail("no SUPABASE_ACCESS_TOKEN and no Supabase CLI keychain token (nothing was called).");
}

const endpoint = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };

async function readConfig() {
  const response = await fetch(endpoint, { headers });
  if (!response.ok) fail(`GET config/auth returned ${response.status}.`);
  return response.json();
}

function safeSummary(config) {
  return {
    smtp_host: config.smtp_host ?? null,
    smtp_port: config.smtp_port ?? null,
    smtp_user: config.smtp_user ?? null,
    smtp_pass_set: typeof config.smtp_pass === "string" && config.smtp_pass !== "",
    smtp_admin_email: config.smtp_admin_email ?? null,
    smtp_sender_name: config.smtp_sender_name ?? null,
    rate_limit_email_sent: config.rate_limit_email_sent ?? null,
    external_email_enabled: config.external_email_enabled ?? null,
    mailer_subjects_magic_link: config.mailer_subjects_magic_link ?? null,
    mailer_otp_length: config.mailer_otp_length ?? null,
    mailer_otp_exp: config.mailer_otp_exp ?? null,
    magic_link_template_matches: config.mailer_templates_magic_link_content === template,
  };
}

/** Compares the persisted config with the target; returns the mismatched field names. */
function mismatches(config) {
  const expected = {
    smtp_host: SMTP_HOST,
    smtp_port: String(SMTP_PORT),
    smtp_user: SMTP_USER,
    smtp_admin_email: from,
    smtp_sender_name: SENDER_NAME,
    rate_limit_email_sent: String(rateLimit),
    external_email_enabled: "true",
    mailer_subjects_magic_link: subject,
    mailer_otp_length: String(otpLength),
    mailer_otp_exp: String(otpExpiry),
    mailer_templates_magic_link_content: template,
  };
  return Object.entries(expected)
    .filter(([field, value]) => String(config[field] ?? "") !== value)
    .map(([field]) => field);
}

const before = await readConfig();
process.stdout.write(`before ${JSON.stringify(safeSummary(before))}\n`);

if (!checkOnly) {
  const patch = {
    smtp_host: SMTP_HOST,
    smtp_port: String(SMTP_PORT),
    smtp_user: SMTP_USER,
    smtp_pass: resendKey,
    smtp_admin_email: from,
    smtp_sender_name: SENDER_NAME,
    rate_limit_email_sent: rateLimit,
    mailer_subjects_magic_link: subject,
    mailer_otp_length: otpLength,
    mailer_otp_exp: otpExpiry,
    mailer_templates_magic_link_content: template,
  };
  if (before.external_email_enabled === false) patch.external_email_enabled = true;
  const response = await fetch(endpoint, {
    method: "PATCH",
    headers,
    body: JSON.stringify(patch),
  });
  if (!response.ok) fail(`PATCH config/auth returned ${response.status}.`);
  process.stdout.write(`patch ${response.status} fields=${Object.keys(patch).join(",")}\n`);
}

const after = await readConfig();
process.stdout.write(`after ${JSON.stringify(safeSummary(after))}\n`);
const wrong = mismatches(after);
if (wrong.length > 0) fail(`read-back mismatch: ${wrong.join(", ")}.`);
process.stdout.write(
  `OK smtp_host=${after.smtp_host} rate_limit_email_sent=${after.rate_limit_email_sent}\n`,
);
