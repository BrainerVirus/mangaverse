#!/usr/bin/env node
// Proves the client-facing path: PostgREST exposes sync.pull and the catalogue RPCs under
// the `sync` profile, accepts a signed JWT and runs the function, which refuses a caller
// with no `sync.accounts` marker (42501, HTTP 403). Every call is refused, so nothing is
// written and it is safe to run against local data. The provisioned 200 path and
// offboarding are proven live by offboarding.mjs; the SQL suite covers the rest in depth.

import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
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

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

let status;
try {
  status = readLocalStatus();
} catch (error) {
  console.error(`FAIL: could not read local Supabase status: ${error.message}`);
  process.exit(1);
}

const restUrl = status.REST_URL ?? "http://127.0.0.1:54321/rest/v1";
const anonKey = status.ANON_KEY;
const jwtSecret = status.JWT_SECRET;

if (!anonKey || !jwtSecret) {
  console.error("FAIL: local anon key or JWT secret missing; is the stack running?");
  process.exit(1);
}

const now = Math.floor(Date.now() / 1000);
const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));

function signToken(claims) {
  const payload = base64url(JSON.stringify({ iss: "supabase-demo", exp: now + 3600, ...claims }));
  const signature = createHmac("sha256", jwtSecret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

const unprovisioned = signToken({
  role: "authenticated",
  sub: "11111111-1111-4111-8111-111111111111",
});
const catalog = { p_channel: "stable", p_revision: 1, p_envelope: "{}" };

const probes = [
  {
    label: "sync.pull refuses an unprovisioned caller",
    rpc: "pull",
    token: unprovisioned,
    args: { p_cursor: 0, p_limit: 1 },
    expected: [403, "42501", "sync account unavailable"],
  },
  {
    label: "sync.get_catalog refuses an unprovisioned caller",
    rpc: "get_catalog",
    token: unprovisioned,
    args: { p_channel: "stable", p_known_revision: null },
    expected: [403, "42501", "sync account unavailable"],
  },
  {
    label: "sync.publish_catalog refuses a signed-in user",
    rpc: "publish_catalog",
    token: unprovisioned,
    args: catalog,
    expected: [403, "42501", "permission denied for function publish_catalog"],
  },
  {
    label: "sync.publish_catalog runs for the service role and refuses a mismatched envelope",
    rpc: "publish_catalog",
    token: signToken({ role: "service_role" }),
    args: catalog,
    expected: [400, "22023", "catalog envelope names another channel or revision"],
  },
];

for (const { label, rpc, token, args, expected } of probes) {
  let response;
  try {
    response = await fetch(`${restUrl}/rpc/${rpc}`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
        "Content-Profile": "sync",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
  } catch (error) {
    console.error(`FAIL: could not reach PostgREST: ${error.message}`);
    process.exit(1);
  }

  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }

  const [status, code, message] = expected;
  if (response.status !== status || body?.code !== code || body?.message !== message) {
    console.error(`FAIL: ${label} (HTTP ${response.status}): ${text}`);
    process.exit(1);
  }
  console.log(`ok - ${label} (HTTP ${status}, ${code})`);
}
