#!/usr/bin/env node
// Owner-side provisioning for the invite-only stack (#227/#481/#483).
//
// Public sign-up is disabled (supabase/config.jsonc) and the app signs in with an emailed
// one-time code. This script uses the service role to:
//   1. create the invited auth user (email confirmed) with a random password that is never
//      printed or shared — the person never needs it,
//   2. insert the user's `sync.accounts` marker directly (the row `redeem_invite` used to
//      create), so the gateway and the client agree the account exists.
// Nothing here is imported by the app: it is the documentation-backed owner procedure the
// integration test and a developer both use.
//
// Modes (the hosted mode is opt-in so it can never run by accident):
//   - default: the local stack, discovered with `supabase status -o env` (unchanged).
//   - `--hosted`: the cloud project, using SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from
//     the process environment or the repo-root `.env.local` (gitignored). Both are
//     required: missing one refuses the whole run before any network call or write.
//
// Usage: node scripts/sync/provision-invite.mjs [--hosted] [--email you@example.test]
// Prints one JSON line: { "email", "userId" }. No code, password, key or token is ever
// printed; errors report an HTTP status only.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { findUserByEmail, normalizeInviteEmail } from "./provision-email.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readLocalStatus() {
  const output = execFileSync("supabase", ["status", "-o", "env"], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const values = {};
  for (const line of output.split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
  return values;
}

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

/** Local stack: unchanged behavior — `supabase status` is the only source. */
function readLocalConfig() {
  const status = readLocalStatus();
  const apiUrl = status.API_URL ?? status.SUPABASE_URL ?? "http://127.0.0.1:54321";
  const serviceKey = status.SERVICE_ROLE_KEY ?? status.SECRET_KEY;
  if (serviceKey === undefined) {
    console.error("FAIL: no service-role key from `supabase status`; is the stack running?");
    process.exit(1);
  }
  return { apiUrl, serviceKey };
}

/**
 * Hosted project: explicit opt-in. Values come from the environment first, then the
 * gitignored repo-root `.env.local`. Missing either value refuses before any write.
 */
function readHostedConfig() {
  const fileValues = readDotEnv(join(repoRoot, ".env.local"));
  const pick = (name) => {
    const fromProcess = process.env[name];
    if (typeof fromProcess === "string" && fromProcess.trim() !== "") return fromProcess.trim();
    const fromFile = fileValues[name];
    if (typeof fromFile === "string" && fromFile.trim() !== "") return fromFile.trim();
    return undefined;
  };
  const url = pick("SUPABASE_URL");
  const serviceKey = pick("SUPABASE_SERVICE_ROLE_KEY");
  const missing = [];
  if (url === undefined) missing.push("SUPABASE_URL");
  if (serviceKey === undefined) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  if (missing.length > 0) {
    console.error(
      `FAIL: hosted mode needs ${missing.join(" + ")} in the environment or .env.local (nothing was written).`,
    );
    process.exit(1);
  }
  // `SUPABASE_URL` is a project origin (no `/rest` or `/auth` suffix); drop any trailing slash.
  return { apiUrl: url.replace(/\/+$/, ""), serviceKey };
}

const hosted = process.argv.includes("--hosted");
const { apiUrl, serviceKey } = hosted ? readHostedConfig() : readLocalConfig();

const emailArgIndex = process.argv.indexOf("--email");
const inviteeEmail = normalizeInviteEmail(
  emailArgIndex >= 0 && process.argv[emailArgIndex + 1] !== undefined
    ? process.argv[emailArgIndex + 1]
    : `invitee-${Date.now()}@example.test`,
);

function serviceHeaders(extra = {}) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

/** A random, unshared password. Never printed or returned; OTP is the only sign-in. */
function randomUnsharedPassword() {
  return randomBytes(24).toString("hex");
}

async function listUsers() {
  const response = await fetch(`${apiUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: serviceHeaders(),
  });
  if (!response.ok) throw new Error(`admin list users failed (${response.status})`);
  const body = await response.json();
  return Array.isArray(body) ? body : (body.users ?? []);
}

async function createUser(email, password) {
  const response = await fetch(`${apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: serviceHeaders(),
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null || typeof body.id !== "string") {
    throw new Error(`admin create user failed (${response.status})`);
  }
  return body.id;
}

async function replacePassword(userId, password) {
  const response = await fetch(`${apiUrl}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: serviceHeaders(),
    body: JSON.stringify({ password, email_confirm: true }),
  });
  if (!response.ok) throw new Error(`admin update user failed (${response.status})`);
}

/** Creates the caller's `sync.accounts` marker exactly as redeem_invite did (generation 0). */
async function ensureAccount(userId) {
  const response = await fetch(`${apiUrl}/rest/v1/accounts`, {
    method: "POST",
    headers: serviceHeaders({
      "Accept-Profile": "sync",
      "Content-Profile": "sync",
      Prefer: "resolution=ignore-duplicates,return=minimal",
    }),
    body: JSON.stringify([{ user_id: userId }]),
  });
  if (!response.ok) throw new Error(`marker insert failed (${response.status})`);
}

async function provision(email) {
  const existing = findUserByEmail(await listUsers(), email);
  if (existing !== undefined) {
    // A returning account: rotate any old credential so an invite-as-password cannot work.
    await replacePassword(existing.id, randomUnsharedPassword());
    await ensureAccount(existing.id);
    return existing.id;
  }
  const userId = await createUser(email, randomUnsharedPassword());
  await ensureAccount(userId);
  return userId;
}

const userId = await provision(inviteeEmail);
process.stdout.write(`${JSON.stringify({ email: inviteeEmail, userId })}\n`);
