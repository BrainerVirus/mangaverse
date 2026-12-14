#!/usr/bin/env node
// Live offboarding proof on the local stack (A10, FU11).
//
// Creates two throwaway auth users through the admin API, provisions their sync markers
// with the service role, signs both in for real access tokens and writes data with them.
// It then deletes user A through the admin API and checks, against the running stack:
//   - A's marker, records, setting fields and devices are gone (service-role readback);
//   - A's still-unexpired token gets 403 from PostgREST sync.pull and sync.push, and
//     403 not_invited from the gateway's authenticated /fetch route;
//   - B's marker and rows are intact and B still pulls and passes the gateway.
// Both users are deleted at the end and their rows verified zero. Keys, passwords and
// tokens stay in memory and are never printed. Local stack only: refuses another host.

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createGateway } from "../../gateway/src/gateway.ts";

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

let status;
try {
  status = readLocalStatus();
} catch (error) {
  console.error(`FAIL: could not read local Supabase status: ${error.message}`);
  process.exit(1);
}

const apiUrl = (status.API_URL ?? "http://127.0.0.1:54321").replace(/\/+$/, "");
const restUrl = status.REST_URL ?? `${apiUrl}/rest/v1`;
const anonKey = status.ANON_KEY;
const serviceKey = status.SERVICE_ROLE_KEY;

if (!anonKey || !serviceKey) {
  console.error("FAIL: local anon or service-role key missing; is the stack running?");
  process.exit(1);
}
const apiHost = new URL(apiUrl).hostname;
if (apiHost !== "127.0.0.1" && apiHost !== "localhost") {
  console.error("FAIL: offboarding proof runs against the local stack only");
  process.exit(1);
}

const failures = [];
function check(condition, message) {
  if (condition) {
    console.log(`ok - ${message}`);
  } else {
    console.log(`not ok - ${message}`);
    failures.push(message);
  }
}

const serviceHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  "Content-Type": "application/json",
};

async function admin(method, path, body) {
  const response = await fetch(`${apiUrl}/auth/v1/admin${path}`, {
    method,
    headers: serviceHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`admin ${method} ${path.split("/")[1]}: HTTP ${response.status}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function createUser() {
  const email = `offboard-${randomBytes(6).toString("hex")}@example.com`;
  const password = randomBytes(24).toString("base64url");
  const user = await admin("POST", "/users", { email, password, email_confirm: true });
  return { id: user.id, email, password };
}

async function signIn(user) {
  const response = await fetch(`${apiUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  if (!response.ok) throw new Error(`sign-in: HTTP ${response.status}`);
  const body = await response.json();
  return body.access_token;
}

async function serviceRest(method, path, body) {
  const response = await fetch(`${restUrl}${path}`, {
    method,
    headers: {
      ...serviceHeaders,
      "Accept-Profile": "sync",
      "Content-Profile": "sync",
      Prefer: "return=minimal",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new Error(`service ${method} ${path.split("?")[0]}: HTTP ${response.status}`);
  const text = await response.text();
  return text.length > 0 ? JSON.parse(text) : null;
}

async function rowCounts(userId) {
  const counts = {};
  for (const table of ["accounts", "records", "setting_fields", "devices"]) {
    const rows = await serviceRest("GET", `/${table}?select=user_id&user_id=eq.${userId}`);
    counts[table] = rows.length;
  }
  return counts;
}

async function userRpc(token, name, body) {
  const response = await fetch(`${restUrl}/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      "Content-Profile": "sync",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, body: json };
}

async function userInsertDevice(token, userId) {
  const response = await fetch(`${restUrl}/devices`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      "Content-Profile": "sync",
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({ user_id: userId, device_id: randomUUID() }),
  });
  await response.text();
  return response.status;
}

function seedBatch(deviceId) {
  const hlc = `${String(Date.now()).padStart(16, "0")}-000000`;
  return [
    {
      collection: "categories",
      record_key: `offboard-${randomBytes(4).toString("hex")}`,
      hlc,
      device_id: deviceId,
      payload: { name: "offboarding proof" },
    },
    {
      collection: "app_settings",
      record_key: "app",
      fields: { theme: { hlc, device_id: deviceId, value: "dark" } },
    },
  ];
}

// This proof exercises auth/offboarding, not quota behaviour: give the
// in-process gateway a minimal coordinated binding so its S14 fail-closed
// limiter/KV checks can pass. It never reaches a fetch.
function testKv() {
  return {
    async get() {
      return null;
    },
  };
}
function testQuota() {
  const stub = {
    async fetch(request) {
      const body = JSON.parse(await request.text());
      return Response.json({
        ok: true,
        action: body.action,
        budgetSpent: false,
        budgetRemaining: 1,
        retryAfterMs: 60_000,
      });
    },
  };
  return { idFromName: (name) => name, get: () => stub };
}

function newGateway(now = () => Date.now()) {
  return createGateway(
    {
      SUPABASE_URL: apiUrl,
      SUPABASE_ANON_KEY: anonKey,
      GATEWAY_KV: testKv(),
      GATEWAY_QUOTA: testQuota(),
    },
    { now },
  );
}

async function gatewayStatus(gateway, token) {
  // No `url` parameter: an authenticated caller gets 400 bad_url without any upstream
  // request, so the status shows whether the auth gate passed.
  const response = await gateway.handle(
    new Request("http://gateway.local/fetch", { headers: { authorization: `Bearer ${token}` } }),
  );
  const body = await response.json();
  return { status: response.status, error: body.error };
}

const users = [];
try {
  const a = await createUser();
  users.push(a);
  const b = await createUser();
  users.push(b);

  for (const user of users) {
    await serviceRest("POST", "/accounts", { user_id: user.id });
    user.token = await signIn(user);
    const push = await userRpc(user.token, "push", {
      p_records: seedBatch(randomUUID()),
      p_generation: 0,
    });
    if (push.status !== 200 || push.body?.accepted?.length !== 2) {
      throw new Error(`seed push: HTTP ${push.status}`);
    }
    const device = await userInsertDevice(user.token, user.id);
    if (device !== 201) throw new Error(`seed device: HTTP ${device}`);
  }

  const before = await rowCounts(a.id);
  check(
    before.accounts === 1 &&
      before.records === 1 &&
      before.setting_fields === 1 &&
      before.devices === 1,
    "A is provisioned with a marker, a record, a setting field and a device",
  );
  const pullBefore = await userRpc(a.token, "pull", { p_cursor: 0, p_limit: 10 });
  check(pullBefore.status === 200, `A pulls before deletion (HTTP ${pullBefore.status})`);

  // A long-lived isolate that already admitted A, with a controllable clock.
  let clock = Date.now();
  const warmGateway = newGateway(() => clock);
  const gatewayBefore = await gatewayStatus(warmGateway, a.token);
  check(
    gatewayBefore.status === 400 && gatewayBefore.error === "bad_url",
    `the gateway admits A before deletion (HTTP ${gatewayBefore.status})`,
  );

  await admin("DELETE", `/users/${a.id}`);
  users.splice(users.indexOf(a), 1);

  const after = await rowCounts(a.id);
  check(
    after.accounts === 0 &&
      after.records === 0 &&
      after.setting_fields === 0 &&
      after.devices === 0,
    `A's marker, records, setting fields and devices are gone (${JSON.stringify(after)})`,
  );

  const pullAfter = await userRpc(a.token, "pull", { p_cursor: 0, p_limit: 10 });
  check(
    pullAfter.status === 403,
    `deleted A, unexpired JWT -> PostgREST sync.pull HTTP ${pullAfter.status}`,
  );
  const pushAfter = await userRpc(a.token, "push", {
    p_records: seedBatch(randomUUID()),
    p_generation: 0,
  });
  check(
    pushAfter.status === 403,
    `deleted A, unexpired JWT -> PostgREST sync.push HTTP ${pushAfter.status}`,
  );
  const deviceAfter = await userInsertDevice(a.token, a.id);
  check(
    deviceAfter === 403,
    `deleted A, unexpired JWT -> direct devices insert HTTP ${deviceAfter}`,
  );

  const coldGateway = await gatewayStatus(newGateway(), a.token);
  check(
    coldGateway.status === 403 && coldGateway.error === "not_invited",
    `deleted A, unexpired JWT -> gateway /fetch on a fresh isolate HTTP ${coldGateway.status} ${coldGateway.error}`,
  );
  const warmWithinCache = await gatewayStatus(warmGateway, a.token);
  console.log(
    `# measured: the isolate that admitted A within 30 s still answers HTTP ${warmWithinCache.status} ` +
      "(positive marker cache, documented in gateway/README.md)",
  );
  clock += 31_000;
  const warmAfterCache = await gatewayStatus(warmGateway, a.token);
  check(
    warmAfterCache.status === 403 && warmAfterCache.error === "not_invited",
    `deleted A, unexpired JWT -> the warm isolate after its 30 s marker cache HTTP ${warmAfterCache.status} ${warmAfterCache.error}`,
  );

  const other = await rowCounts(b.id);
  check(
    other.accounts === 1 &&
      other.records === 1 &&
      other.setting_fields === 1 &&
      other.devices === 1,
    `B's marker and rows are intact (${JSON.stringify(other)})`,
  );
  const pullOther = await userRpc(b.token, "pull", { p_cursor: 0, p_limit: 10 });
  check(
    pullOther.status === 200 && pullOther.body?.records?.length === 1,
    `B still pulls its record (HTTP ${pullOther.status})`,
  );
  const gatewayOther = await gatewayStatus(newGateway(), b.token);
  check(gatewayOther.status === 400, `the gateway still admits B (HTTP ${gatewayOther.status})`);
} catch (error) {
  failures.push(error.message);
  console.log(`not ok - offboarding proof aborted: ${error.message}`);
} finally {
  const ids = [];
  for (const user of users) {
    ids.push(user.id);
    try {
      await admin("DELETE", `/users/${user.id}`);
    } catch (error) {
      failures.push(`cleanup: ${error.message}`);
    }
  }
  for (const id of ids) {
    try {
      const left = await rowCounts(id);
      const total = Object.values(left).reduce((sum, count) => sum + count, 0);
      check(total === 0, "a throwaway user's sync rows are zero after cleanup");
    } catch (error) {
      failures.push(`cleanup readback: ${error.message}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`FAIL: ${failures.length} offboarding check(s) failed`);
  process.exit(1);
}
