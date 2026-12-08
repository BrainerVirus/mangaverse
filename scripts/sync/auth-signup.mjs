#!/usr/bin/env node
// Proves public sign-up is refused on the local Auth server (spec S3, brief item 5).
//
// The local stack disables sign-up in supabase/config.jsonc. This script asks the
// Auth endpoint directly rather than trusting the config file. It reads the local
// anon key from `supabase status`; nothing is written to disk or committed.

import { execFileSync } from "node:child_process";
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
    if (!match) continue;
    values[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
  return values;
}

let status;
try {
  status = readLocalStatus();
} catch (error) {
  console.error(`FAIL: could not read local Supabase status: ${error.message}`);
  process.exit(1);
}

const apiUrl = status.API_URL ?? status.SUPABASE_URL ?? "http://127.0.0.1:54321";
const anonKey = status.ANON_KEY ?? status.SUPABASE_ANON_KEY;

if (!anonKey) {
  console.error("FAIL: no local anon key from `supabase status`; is the stack running?");
  process.exit(1);
}

const email = `uninvited-${Date.now()}@example.test`;
const response = await fetch(`${apiUrl}/auth/v1/signup`, {
  method: "POST",
  headers: {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ email, password: `local-${Date.now()}-password` }),
});

const text = await response.text();
let body;
try {
  body = JSON.parse(text);
} catch {
  body = null;
}

const refused =
  !response.ok &&
  (body?.error_code === "signup_disabled" ||
    body?.code === 422 ||
    response.status === 400 ||
    response.status === 403 ||
    response.status === 422);

if (!refused) {
  console.error(`FAIL: uninvited sign-up was not refused (HTTP ${response.status}): ${text}`);
  process.exit(1);
}

console.log(
  `ok - uninvited sign-up refused (HTTP ${response.status}` +
    `${body?.error_code ? `, ${body.error_code}` : ""})`,
);
