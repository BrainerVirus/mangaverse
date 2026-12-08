#!/usr/bin/env node
// Owner-side provisioning for the invite-only local stack (#227).
//
// Public sign-up is disabled (supabase/config.jsonc). This script uses the service role
// to:
//   1. mint an invite as the owner account (sync.mint_invite),
//   2. create the invited auth user with the invite code as their initial password.
// The app then signs in through the password grant and redeems the invite once. Nothing
// here is imported by the app: it is the documentation-backed owner procedure the
// integration test and a developer both use.
//
// Usage: node scripts/sync/provision-invite.mjs [--email you@example.test]
// Prints one JSON line: { "email", "code", "userId", "generation" }.

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OWNER_EMAIL = "sync-owner@mangaverse.local";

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
    throw new Error(`admin create user failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body.id;
}

async function updatePassword(userId, password) {
  const response = await fetch(`${apiUrl}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: serviceHeaders(),
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new Error(`admin update password failed (${response.status})`);
}

async function ensureOwner() {
  const existing = (await listUsers()).find((user) => user.email === OWNER_EMAIL);
  if (existing !== undefined) return existing.id;
  return createUser(OWNER_EMAIL, randomBytes(24).toString("hex"));
}

async function mintInvite(ownerId) {
  const response = await fetch(`${apiUrl}/rest/v1/rpc/mint_invite`, {
    method: "POST",
    headers: serviceHeaders({ "Accept-Profile": "sync", "Content-Profile": "sync" }),
    body: JSON.stringify({ p_created_by: ownerId }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body !== "string") {
    throw new Error(`mint_invite failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

const ownerId = await ensureOwner();
const code = await mintInvite(ownerId);
const existing = (await listUsers()).find((user) => user.email === inviteeEmail);
const userId = existing === undefined ? await createUser(inviteeEmail, code) : existing.id;
if (existing !== undefined) await updatePassword(userId, code);

process.stdout.write(
  `${JSON.stringify({ email: inviteeEmail, code, userId, generation: 0, ownerId })}\n`,
);
