#!/usr/bin/env node
// Proves the client-facing path: PostgREST exposes sync.pull under the `sync` profile,
// accepts a signed authenticated JWT and runs the function, which refuses a caller with
// no `sync.accounts` marker (42501, HTTP 403). Read-only, so it is safe to run against
// local data. The provisioned 200 path and offboarding are proven live by
// offboarding.mjs; the SQL suite covers merge and isolation in depth.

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
const payload = base64url(
  JSON.stringify({
    iss: "supabase-demo",
    role: "authenticated",
    sub: "11111111-1111-4111-8111-111111111111",
    exp: now + 3600,
  }),
);
const signature = createHmac("sha256", jwtSecret)
  .update(`${header}.${payload}`)
  .digest("base64url");
const token = `${header}.${payload}.${signature}`;

let response;
try {
  response = await fetch(`${restUrl}/rpc/pull`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      "Content-Profile": "sync",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_cursor: 0, p_limit: 1 }),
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

const refused =
  response.status === 403 &&
  body !== null &&
  body.code === "42501" &&
  body.message === "sync account unavailable";

if (!refused) {
  console.error(
    `FAIL: sync.pull through PostgREST for an unprovisioned JWT (HTTP ${response.status}): ${text}`,
  );
  process.exit(1);
}

console.log(
  `ok - PostgREST runs sync.pull with a signed JWT and refuses an unprovisioned caller ` +
    `(HTTP ${response.status}, ${body.code})`,
);
