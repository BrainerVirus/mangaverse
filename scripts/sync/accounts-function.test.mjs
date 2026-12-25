// Behavior tests for the `accounts` Supabase Edge Function (supabase/functions/accounts),
// against the in-memory fake. No network, no deployed function, no real account.
//
// Run: node --test scripts/sync/accounts-function.test.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { handleAccountsRequest } from "../../supabase/functions/accounts/handler.ts";
import {
  ANON_KEY,
  API,
  CF_TOKEN,
  OTHER_TOKEN,
  OWNER_TOKEN,
  RANDOM_SECRET,
  SECRET_API_KEY,
  SERVICE_KEY,
  assertNoSecrets,
  fakeBackend,
} from "./invite-admin-fixture.mjs";

const SITE = "https://reader.example.test";

/** What a hosted project gives the function: injected keys plus the owner's own secrets. */
function functionEnv(backend, extra = {}) {
  return {
    SUPABASE_URL: API,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: ANON_KEY }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_API_KEY }),
    INVITE_ADMIN_OWNER_USER_ID: backend.ownerId,
    SITE_URL: `${SITE}/`,
    CLOUDFLARE_ACCOUNT_ID: "acct",
    CLOUDFLARE_API_TOKEN: CF_TOKEN,
    GATEWAY_KV_NAMESPACE_ID: "ns",
    ...extra,
  };
}

function request(body, { token, method = "POST", origin = SITE, headers = {} } = {}) {
  return new Request("https://proj.supabase.co/functions/v1/accounts", {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(origin === null ? {} : { Origin: origin }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

async function call(backend, req, env = functionEnv(backend)) {
  const logs = [];
  const response = await handleAccountsRequest(req, env, {
    fetchImpl: backend.fetchImpl,
    log: (line) => logs.push(line),
    randomSecret: () => RANDOM_SECRET,
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: text === "" ? null : JSON.parse(text),
    headers: response.headers,
    logs,
  };
}

const ACTIONS = (backend) => [
  { action: "list" },
  { action: "invite", email: "sneak@example.test" },
  { action: "resend", userId: backend.ownerId },
  { action: "disable", userId: backend.ownerId, confirm: "owner@example.test" },
  { action: "enable", userId: backend.ownerId },
  { action: "remove", userId: backend.ownerId, confirm: "owner@example.test" },
];

test("an anonymous caller is refused for every action, before any upstream call", async () => {
  const backend = fakeBackend();
  for (const body of ACTIONS(backend)) {
    for (const headers of [
      {},
      { apikey: ANON_KEY },
      { apikey: SECRET_API_KEY },
      { Authorization: "Basic b3duZXI6b3duZXI=" },
    ]) {
      const reply = await call(backend, request(body, { headers }));
      assert.equal(reply.status, 404, body.action);
      assert.equal(reply.text, '{"error":"not_found"}');
      assert.deepEqual(reply.logs, []);
    }
  }
  assert.deepEqual(backend.requests, []);
});

test("a signed-in non-owner, a forged token and an API key as bearer are refused alike", async () => {
  const backend = fakeBackend();
  for (const token of [OTHER_TOKEN, "forged", ANON_KEY, SECRET_API_KEY, SERVICE_KEY]) {
    for (const body of ACTIONS(backend)) {
      const reply = await call(backend, request(body, { token }));
      assert.equal(reply.status, 404, body.action);
      assert.equal(reply.text, '{"error":"not_found"}');
    }
  }
  assert.ok(
    backend.requests.every((line) => line === "GET /auth/v1/user"),
    "only the identity check ran",
  );
  assert.equal(backend.users.size, 1);
  assert.equal(backend.kv.value, null);
});

test("a caller cannot name themself owner in the body, the headers or the URL", async () => {
  const backend = fakeBackend();
  const claims = { ownerUserId: backend.otherId, INVITE_ADMIN_OWNER_USER_ID: backend.otherId };
  const base = request(
    { action: "list", ...claims },
    { token: OTHER_TOKEN, headers: { "X-User-Id": backend.ownerId } },
  );
  const reply = await call(backend, new Request(`${base.url}?owner=${backend.otherId}`, base));
  assert.equal(reply.status, 404);
});

test("a missing setting closes the function to everyone, the owner included", async () => {
  const backend = fakeBackend();
  for (const missing of [
    { INVITE_ADMIN_OWNER_USER_ID: undefined },
    { INVITE_ADMIN_OWNER_USER_ID: " " },
    { SUPABASE_URL: undefined },
    { SUPABASE_SECRET_KEYS: undefined },
    { SUPABASE_SECRET_KEYS: "{not json" },
    { SUPABASE_SECRET_KEYS: JSON.stringify({ other: SECRET_API_KEY }) },
    { SUPABASE_PUBLISHABLE_KEYS: undefined },
  ]) {
    const reply = await call(
      backend,
      request({ action: "list" }, { token: OWNER_TOKEN }),
      functionEnv(backend, missing),
    );
    assert.equal(reply.status, 404, JSON.stringify(missing));
    assert.equal(reply.text, '{"error":"not_found"}');
  }
  assert.deepEqual(backend.requests, []);
});

test("the owner invites, lists, disables, enables and removes an account", async () => {
  const backend = fakeBackend();
  const owner = (body) => call(backend, request(body, { token: OWNER_TOKEN }));

  const invited = await owner({ action: "invite", email: "Friend@Example.test" });
  assert.equal(invited.status, 200);
  assert.equal(invited.body.link.email, "not_configured");
  const { userId } = invited.body;
  assert.equal(backend.markers.has(userId), true);

  const listed = await owner({ action: "list" });
  assert.deepEqual(
    listed.body.invitees.map((row) => `${row.email}:${row.status}`),
    ["friend@example.test:invited", "owner@example.test:active"],
  );
  assert.equal(listed.headers.get("cache-control"), "no-store");

  const disabled = await owner({ action: "disable", userId, confirm: "friend@example.test" });
  assert.equal(disabled.body.gateway, "listed");
  assert.equal(backend.markers.has(userId), false);

  assert.equal((await owner({ action: "enable", userId })).status, 200);
  assert.equal(backend.markers.has(userId), true);

  const self = await owner({
    action: "remove",
    userId: backend.ownerId,
    confirm: "owner@example.test",
  });
  assert.equal(self.status, 409);
  assert.equal(self.body.error, "self");

  const removed = await owner({ action: "remove", userId, confirm: "friend@example.test" });
  assert.equal(removed.status, 200);
  assert.equal(backend.users.has(userId), false);

  const replies = [invited, listed, disabled, self, removed];
  assertNoSecrets(
    replies.map((r) => r.text + r.logs.join("") + JSON.stringify([...r.headers])).join(""),
    "function output",
  );
  assert.ok(replies.every((r) => r.logs.length === 1));
  assert.ok(replies.every((r) => !r.logs[0].includes("@example.test")));
});

test("the owner gets account state only: no synced content, private profile data or exact times", async () => {
  const backend = fakeBackend();
  const owner = (body) => call(backend, request(body, { token: OWNER_TOKEN }));
  const { userId } = (await owner({ action: "invite", email: "friend@example.test" })).body;
  Object.assign(backend.users.get(userId), {
    created_at: "2026-12-10T08:09:10Z",
    last_sign_in_at: "2026-12-11T22:05:33.123Z",
    phone: "PRIVATE-phone",
    user_metadata: { username: "PRIVATE-name", avatar: "PRIVATE-avatar" },
    app_metadata: { note: "PRIVATE-note" },
    identities: [{ identity_data: { full_name: "PRIVATE-identity" } }],
  });
  Object.assign(backend.markers.get(userId), { sealed: "PRIVATE-marker" });
  backend.records.set(userId, ["PRIVATE-title"]);

  const listed = await owner({ action: "list" });
  assert.deepEqual(
    listed.body.invitees.find((row) => row.userId === userId),
    {
      userId,
      email: "friend@example.test",
      status: "active",
      hasSyncMarker: true,
      gatewayDisabled: false,
      createdAt: "2026-12-10",
      lastSignInAt: "2026-12-11",
      disabledAt: null,
    },
  );
  const confirm = "friend@example.test";
  const replies = [
    listed,
    await owner({ action: "resend", userId }),
    await owner({ action: "disable", userId, confirm }),
    await owner({ action: "enable", userId }),
    await owner({ action: "remove", userId, confirm }),
  ];
  assert.ok(replies.every((reply) => reply.status === 200));
  const output = replies.map((reply) => reply.text + reply.logs.join("")).join("");
  assert.doesNotMatch(output, /PRIVATE|22:05/);

  // Of the sync tables, only the account marker and the invite links are ever touched.
  const database = backend.requests.filter((line) => line.includes("/rest/"));
  assert.ok(database.length > 0);
  assert.ok(database.every((line) => / \/rest\/v1\/(accounts|rpc\/mint_invite_link)$/.test(line)));
});

test("a project that still has only the legacy keys works too", async () => {
  const backend = fakeBackend();
  const reply = await call(
    backend,
    request({ action: "list" }, { token: OWNER_TOKEN }),
    functionEnv(backend, {
      SUPABASE_SECRET_KEYS: undefined,
      SUPABASE_PUBLISHABLE_KEYS: undefined,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      SUPABASE_ANON_KEY: ANON_KEY,
    }),
  );
  assert.equal(reply.status, 200);
});

test("only the configured site may read replies from a browser", async () => {
  const backend = fakeBackend();
  const preflight = await call(backend, request(null, { method: "OPTIONS" }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), SITE);
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST");
  assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/);
  assert.match(preflight.headers.get("access-control-allow-headers"), /content-type/);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), null);

  const listed = await call(backend, request({ action: "list" }, { token: OWNER_TOKEN }));
  assert.equal(listed.headers.get("access-control-allow-origin"), SITE);
  assert.equal(listed.headers.get("vary"), "Origin");

  // The page needs to read a refusal as well, to show "not available".
  const refused = await call(backend, request({ action: "list" }, { token: OTHER_TOKEN }));
  assert.equal(refused.headers.get("access-control-allow-origin"), SITE);

  for (const origin of ["https://evil.test", `${SITE}.evil.test`, "null", null]) {
    const foreign = await call(backend, request(null, { method: "OPTIONS", origin }));
    assert.equal(foreign.status, 404, String(origin));
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  }
  for (const SITE_URL of [undefined, "", "not a url"]) {
    const unset = await call(
      backend,
      request(null, { method: "OPTIONS" }),
      functionEnv(backend, { SITE_URL }),
    );
    assert.equal(unset.status, 404);
    assert.equal(unset.headers.get("access-control-allow-origin"), null);
  }
});

test("the function checks callers itself, so the platform check is off for it only", () => {
  const config = readFileSync(new URL("../../supabase/config.jsonc", import.meta.url), "utf8");
  assert.match(config, /"functions":\s*\{[^}]*"accounts":\s*\{[^}]*"verify_jwt": false/);
  assert.equal(config.match(/"verify_jwt"/g).length, 1);
});
