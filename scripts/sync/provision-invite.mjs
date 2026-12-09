#!/usr/bin/env node
// Owner-side provisioning for the invite-only local stack (#227/#481).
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
// Usage: node scripts/sync/provision-invite.mjs [--email you@example.test]
// Prints one JSON line: { "email", "userId" }. No code, password or token is ever printed.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

const status = readLocalStatus();
const apiUrl = status.API_URL ?? status.SUPABASE_URL ?? "http://127.0.0.1:54321";
const serviceKey = status.SERVICE_ROLE_KEY ?? status.SECRET_KEY;
if (serviceKey === undefined) {
  console.error("FAIL: no service-role key from `supabase status`; is the stack running?");
  process.exit(1);
}

const emailArgIndex = process.argv.indexOf("--email");
const inviteeEmail =
  emailArgIndex >= 0 && process.argv[emailArgIndex + 1] !== undefined
    ? process.argv[emailArgIndex + 1]
    : `invitee-${Date.now()}@example.test`;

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
  const existing = (await listUsers()).find((user) => user.email === email);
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
