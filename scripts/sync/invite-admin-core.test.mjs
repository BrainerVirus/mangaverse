// Behavior tests for owner invite administration: the core, the HTTP endpoint and the CLI,
// against an in-memory fake of GoTrue's admin API, PostgREST's sync.accounts, the OTP
// endpoint and the gateway's KV list. No network, no real account, no real code.
//
// Run: node --test scripts/sync/invite-admin-core.test.mjs

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  InviteAdminError,
  cloudflareRevocationStore,
  createInviteAdmin,
  handleInviteAdminRequest,
  normalizeInviteEmail,
  parseDisabledUsers,
} from "./invite-admin-core.mjs";
import {
  ANON_KEY,
  API,
  CF_TOKEN,
  OTHER_TOKEN,
  OWNER_TOKEN,
  RANDOM_SECRET,
  SERVICE_KEY,
  assertNoSecrets,
  fakeBackend,
} from "./invite-admin-fixture.mjs";
import { parseArgs, resolveConfig, runCli } from "./manage-invites.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function makeAdmin(backend, extra = {}) {
  const audit = [];
  const admin = createInviteAdmin({
    apiUrl: API,
    serviceKey: SERVICE_KEY,
    anonKey: ANON_KEY,
    fetchImpl: backend.fetchImpl,
    revocations: {
      read: async () => parseDisabledUsers(backend.kv.value ?? ""),
      write: async (ids) => {
        backend.kv.value = JSON.stringify(ids);
      },
    },
    ownerUserId: backend.ownerId,
    actor: "test",
    audit: (event) => audit.push(event),
    randomSecret: () => RANDOM_SECRET,
    now: () => new Date("2026-12-10T12:00:00Z"),
    ...extra,
  });
  return { admin, audit };
}

const mutatingRequests = (backend) =>
  backend.requests.filter(
    (line) => !line.startsWith("GET ") && line !== "GET kv" && !line.endsWith("/auth/v1/user"),
  );

// ---------------------------------------------------------------------------------------

test("an email is normalized the way GoTrue stores it, and junk is refused", () => {
  assert.equal(normalizeInviteEmail("  Alice@Example.TEST "), "alice@example.test");
  for (const bad of [
    "",
    "   ",
    "no-at-sign",
    "a@b",
    "a b@example.test",
    "@example.test",
    42,
    undefined,
    `${"x".repeat(250)}@e.co`,
  ]) {
    assert.throws(
      () => normalizeInviteEmail(bad),
      (error) => error instanceof InviteAdminError && error.code === "invalid_email",
    );
  }
});

test("the disabled-users list parses valid formats and fails closed on malformed input", async () => {
  assert.deepEqual(await parseDisabledUsers('["A-1", " b-2 "]'), ["a-1", "b-2"]);
  assert.deepEqual(await parseDisabledUsers("a-1\n\n B-2 \n"), ["a-1", "b-2"]);
  assert.deepEqual(await parseDisabledUsers("a-1, B-2"), ["a-1", "b-2"]);
  assert.deepEqual(await parseDisabledUsers(""), []);
  assert.deepEqual(await parseDisabledUsers("   "), []);
  for (const malformed of [
    "[not json",
    '["a-1", 3]',
    "[1, 2]",
    '["a-1", ""]',
    '{"users":["a-1"]}',
    "<html>502</html>",
    "not a valid entry",
  ]) {
    await assert.rejects(
      parseDisabledUsers(malformed),
      (error) => error instanceof InviteAdminError && error.code === "upstream",
      malformed,
    );
  }
});

test("a malformed disabled-users KV list refuses without overwriting earlier blocks", async () => {
  const backend = fakeBackend();
  const { admin } = makeAdmin(backend);
  const { userId } = await admin.invite("keep-block@example.test", { sendCode: false });
  backend.kv.value = "[corrupt";

  let writes = 0;
  const guarded = makeAdmin(backend, {
    revocations: {
      read: async () => parseDisabledUsers(backend.kv.value ?? ""),
      write: async (ids) => {
        writes += 1;
        backend.kv.value = JSON.stringify(ids);
      },
    },
  }).admin;

  await assert.rejects(guarded.list(), (error) => error.code === "upstream");
  await assert.rejects(
    guarded.disable({ userId }, "keep-block@example.test"),
    (error) => error.code === "upstream",
  );
  await assert.rejects(
    guarded.remove({ userId }, "keep-block@example.test"),
    (error) => error.code === "upstream",
  );
  assert.equal(writes, 0, "KV was never overwritten");
  assert.equal(backend.kv.value, "[corrupt", "the existing KV payload is untouched");
  assert.equal(backend.users.has(userId), true, "the user was not deleted after KV failure");
});

test("concurrent disable and enable calls never lose a gateway revocation", async () => {
  const backend = fakeBackend();
  const makeCloudflareAdmin = () =>
    makeAdmin(backend, {
      revocations: cloudflareRevocationStore({
        accountId: "acct",
        apiToken: CF_TOKEN,
        namespaceId: "ns",
        fetchImpl: backend.fetchImpl,
      }),
    }).admin;

  const adminA = makeCloudflareAdmin();
  const adminB = makeCloudflareAdmin();
  const first = await adminA.invite("one@example.test", { sendCode: false });
  const second = await adminA.invite("two@example.test", { sendCode: false });
  const third = await adminA.invite("three@example.test", { sendCode: false });
  await adminA.disable({ userId: third.userId }, "three@example.test");

  // Simulate two separate isolates mutating revocations concurrently.
  await Promise.all([
    adminA.disable({ userId: first.userId }, "one@example.test"),
    adminB.disable({ userId: second.userId }, "two@example.test"),
    adminB.enable({ userId: third.userId }),
  ]);

  const listed = await adminA.list();
  const byId = new Map(listed.map((row) => [row.userId, row]));
  assert.equal(byId.get(first.userId).gatewayDisabled, true);
  assert.equal(byId.get(second.userId).gatewayDisabled, true);
  assert.equal(byId.get(third.userId).gatewayDisabled, false);
  assert.equal(backend.kv.entries.has(`disabled-user:${first.userId}`), true);
  assert.equal(backend.kv.entries.has(`disabled-user:${second.userId}`), true);
  assert.equal(backend.kv.entries.has(`disabled-user:${third.userId}`), false);

  // Legacy read/write-only stores also serialize concurrent updates on one instance.
  let legacyList = [];
  const delayedAdmin = makeAdmin(backend, {
    revocations: {
      read: async () => {
        const snapshot = [...legacyList];
        await new Promise((resolve) => setTimeout(resolve, 10));
        return snapshot;
      },
      write: async (ids) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        legacyList = [...ids];
      },
    },
  }).admin;
  const fourth = await delayedAdmin.invite("four@example.test", { sendCode: false });
  const fifth = await delayedAdmin.invite("five@example.test", { sendCode: false });
  await Promise.all([
    delayedAdmin.disable({ userId: fourth.userId }, "four@example.test"),
    delayedAdmin.disable({ userId: fifth.userId }, "five@example.test"),
  ]);
  assert.deepEqual(legacyList, [fourth.userId, fifth.userId].sort());
});

test("invite provisions one confirmed user and marker, asks for a code, and is idempotent", async () => {
  const backend = fakeBackend();
  const { admin, audit } = makeAdmin(backend);

  const first = await admin.invite("  New@Example.TEST ");
  assert.equal(first.created, true);
  assert.equal(first.email, "new@example.test");
  assert.equal(first.codeRequest, "sent");

  const again = await admin.invite("new@example.test");
  assert.equal(again.created, false, "a second invite reuses the account");
  assert.equal(again.userId, first.userId);

  const resent = await admin.resend({ email: "NEW@example.test" });
  assert.equal(resent.codeRequest, "sent");

  const matching = [...backend.users.values()].filter((user) => user.email === "new@example.test");
  assert.equal(matching.length, 1, "exactly one auth user");
  assert.ok(matching[0].email_confirmed_at, "the user is confirmed");
  assert.equal(backend.markers.has(first.userId), true, "the sync marker exists");
  assert.equal(backend.markers.size, 2, "owner + invitee, no duplicate marker");
  assert.deepEqual(backend.otpRequests, [
    "new@example.test",
    "new@example.test",
    "new@example.test",
  ]);
  assert.deepEqual(
    audit.map((event) => `${event.op}:${event.outcome}`),
    ["invite:ok", "invite:ok", "resend:ok"],
  );
  assertNoSecrets(JSON.stringify([first, again, resent, audit]), "invite results");
  assert.ok(
    !JSON.stringify(audit).includes("new@example.test"),
    "audit lines carry ids, not addresses",
  );
});

test("an invite racing another invite (422 email_exists) reuses the account", async () => {
  const backend = fakeBackend();
  const realFetch = backend.fetchImpl;
  let raced = false;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (!raced && url.pathname === "/auth/v1/admin/users" && init.method === "POST") {
      raced = true;
      await realFetch(input, init); // the other tab's create lands first
      return realFetch(input, init); // ours then gets 422
    }
    return realFetch(input, init);
  };
  const { admin } = makeAdmin({ ...backend, fetchImpl });
  const result = await admin.invite("race@example.test", { sendCode: false });
  assert.equal(result.created, false);
  assert.equal(result.codeRequest, "skipped");
  assert.equal(
    [...backend.users.values()].filter((user) => user.email === "race@example.test").length,
    1,
  );
});

test("a rate-limited email provider does not undo an invite, and resend reports it plainly", async () => {
  const backend = fakeBackend({ otpStatus: 429 });
  const { admin } = makeAdmin(backend);
  const invited = await admin.invite("slow@example.test");
  assert.equal(invited.codeRequest, "rate_limited");
  assert.equal(backend.markers.has(invited.userId), true);
  await assert.rejects(
    admin.resend({ userId: invited.userId }),
    (error) => error.code === "rate_limited",
  );
});

test("list shows status, marker and timestamps, with no credential fields", async () => {
  const backend = fakeBackend();
  const { admin } = makeAdmin(backend);
  const pending = await admin.invite("pending@example.test", { sendCode: false });
  const gone = await admin.invite("nomarker@example.test", { sendCode: false });
  backend.markers.delete(gone.userId);
  const invitees = await admin.list();
  const byEmail = Object.fromEntries(invitees.map((row) => [row.email, row]));
  assert.equal(byEmail["owner@example.test"].status, "active");
  assert.equal(byEmail["owner@example.test"].lastSignInAt, "2026-12-02");
  assert.equal(byEmail["pending@example.test"].status, "invited");
  assert.equal(byEmail["pending@example.test"].userId, pending.userId);
  assert.equal(byEmail["pending@example.test"].hasSyncMarker, true);
  assert.equal(byEmail["pending@example.test"].createdAt, "2026-12-10");
  assert.equal(byEmail["pending@example.test"].gatewayDisabled, false);
  assert.equal(byEmail["nomarker@example.test"].status, "no_marker");
  for (const row of invitees) {
    assert.deepEqual(Object.keys(row).sort(), [
      "createdAt",
      "disabledAt",
      "email",
      "gatewayDisabled",
      "hasSyncMarker",
      "lastSignInAt",
      "status",
      "userId",
    ]);
  }
  assertNoSecrets(JSON.stringify(invitees), "list");
});

test("disable cuts the gateway, the session and sync at once, keeps data, and enable restores it", async () => {
  const backend = fakeBackend();
  const { admin, audit } = makeAdmin(backend);
  const { userId } = await admin.invite("reader@example.test", { sendCode: false });
  backend.markers.get(userId).generation = 3;
  backend.records.set(userId, ["progress"]);

  const disabled = await admin.disable({ email: "reader@example.test" }, "Reader@Example.test");
  assert.equal(disabled.gateway, "listed");
  assert.equal(disabled.marker, "removed");
  assert.equal(disabled.data, "kept");
  assert.deepEqual(
    JSON.parse(backend.kv.value),
    [userId],
    "listed in the gateway's disabled-users",
  );
  assert.equal(
    backend.markers.has(userId),
    false,
    "sync RPCs and the gateway marker gate now refuse",
  );
  assert.ok(backend.users.get(userId).banned_until, "banned: no sign-in or refresh");
  assert.deepEqual(backend.records.get(userId), ["progress"], "synced data is kept");

  const row = (await admin.list()).find((item) => item.userId === userId);
  assert.equal(row.status, "disabled");
  assert.equal(row.gatewayDisabled, true);
  assert.equal(row.disabledAt, "2026-12-10T12:00:00.000Z");

  await assert.rejects(admin.invite("reader@example.test"), (error) => error.code === "disabled");
  await assert.rejects(admin.resend({ userId }), (error) => error.code === "disabled");
  assert.equal(
    backend.markers.has(userId),
    false,
    "a refused re-invite does not recreate the marker",
  );
  assert.deepEqual(backend.otpRequests, [], "no code is sent to a disabled account");

  const enabled = await admin.enable({ userId });
  assert.equal(enabled.gateway, "unlisted");
  assert.equal(
    backend.markers.get(userId).generation,
    3,
    "the marker comes back at its generation",
  );
  assert.equal(backend.users.get(userId).banned_until, null);
  assert.deepEqual(JSON.parse(backend.kv.value), []);
  await assert.rejects(admin.enable({ userId }), (error) => error.code === "not_disabled");
  assert.deepEqual(
    audit.filter((event) => event.target === userId).map((event) => `${event.op}:${event.outcome}`),
    ["invite:ok", "disable:ok", "invite:refused", "resend:refused", "enable:ok", "enable:refused"],
  );
});

test("remove lists the id, deletes the user and its synced data, and a re-invite is a new account", async () => {
  const backend = fakeBackend();
  const { admin } = makeAdmin(backend);
  const { userId } = await admin.invite("leaving@example.test", { sendCode: false });
  backend.records.set(userId, ["progress"]);
  const removed = await admin.remove({ userId }, "leaving@example.test");
  assert.equal(removed.data, "deleted");
  assert.equal(removed.gateway, "listed");
  assert.equal(backend.users.has(userId), false);
  assert.equal(backend.markers.has(userId), false);
  assert.equal(backend.records.has(userId), false);
  assert.deepEqual(
    JSON.parse(backend.kv.value),
    [userId],
    "the old id stays listed; ids are never reused",
  );

  const reinvited = await admin.invite("leaving@example.test", { sendCode: false });
  assert.equal(reinvited.created, true);
  assert.notEqual(reinvited.userId, userId);
});

test("disable and remove refuse without the exact confirmation, for the owner, or for an unknown user, changing nothing", async () => {
  const backend = fakeBackend();
  const { admin, audit } = makeAdmin(backend);
  const { userId } = await admin.invite("keep@example.test", { sendCode: false });
  backend.requests.length = 0;

  for (const confirm of [undefined, "", "other@example.test"]) {
    await assert.rejects(
      admin.disable({ userId }, confirm),
      (error) => error.code === "confirmation_required",
    );
    await assert.rejects(
      admin.remove({ userId }, confirm),
      (error) => error.code === "confirmation_required",
    );
  }
  await assert.rejects(
    admin.remove({ userId: backend.ownerId }, "owner@example.test"),
    (error) => error.code === "self",
  );
  await assert.rejects(
    admin.disable({ email: "owner@example.test" }, "owner@example.test"),
    (error) => error.code === "self",
  );
  await assert.rejects(
    admin.remove({ userId: randomUUID() }, "x@example.test"),
    (error) => error.code === "not_found",
  );
  await assert.rejects(
    admin.resend({ userId: "not-a-uuid" }),
    (error) => error.code === "invalid_request",
  );

  assert.deepEqual(mutatingRequests(backend), [], "no write reached Supabase or KV");
  assert.equal(backend.kv.value, null);
  assert.equal(backend.users.size, 2);
  assert.ok(audit.slice(-10).every((event) => event.outcome === "refused"));
});

test("an upstream failure is reported by status only, never with the upstream body or a key", async () => {
  const backend = fakeBackend({ failPath: "/auth/v1/admin/users" });
  const { admin, audit } = makeAdmin(backend);
  await assert.rejects(admin.list(), (error) => {
    assert.equal(error.code, "upstream");
    assert.match(error.message, /\(500\)/);
    assertNoSecrets(`${error.message} ${error.stack}`, "error");
    return true;
  });
  assert.equal(audit.at(-1).outcome, "failed");
});

// --- HTTP endpoint -------------------------------------------------------------------

function serverEnv(backend, extra = {}) {
  return {
    SUPABASE_URL: API,
    SUPABASE_ANON_KEY: ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    INVITE_ADMIN_OWNER_USER_ID: backend.ownerId,
    CLOUDFLARE_ACCOUNT_ID: "acct",
    CLOUDFLARE_API_TOKEN: CF_TOKEN,
    GATEWAY_KV_NAMESPACE_ID: "ns",
    ...extra,
  };
}

function post(body, token, { method = "POST", contentType = "application/json" } = {}) {
  const headers = { "Content-Type": contentType };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  return new Request("https://app.test/api/invite-admin", {
    method,
    headers,
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

async function callEndpoint(backend, request, env = serverEnv(backend)) {
  const logs = [];
  const response = await handleInviteAdminRequest(request, env, {
    fetchImpl: backend.fetchImpl,
    log: (line) => logs.push(line),
    randomSecret: () => RANDOM_SECRET,
  });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text), headers: response.headers, logs };
}

test("without the owner's session the endpoint answers one identical 404 and touches nothing", async () => {
  const backend = fakeBackend();
  const attempts = [
    ["no token", post({ action: "list" })],
    ["bad token", post({ action: "list" }, "forged")],
    ["another user", post({ action: "invite", email: "sneak@example.test" }, OTHER_TOKEN)],
    [
      "another user remove",
      post(
        { action: "remove", userId: backend.ownerId, confirm: "owner@example.test" },
        OTHER_TOKEN,
      ),
    ],
    ["wrong method", post(null, OWNER_TOKEN, { method: "GET" })],
  ];
  const replies = [];
  for (const [label, request] of attempts) {
    const reply = await callEndpoint(backend, request);
    assert.equal(reply.status, 404, label);
    replies.push(reply.text);
  }
  for (const label of ["no service key", "no owner id"]) {
    const env = serverEnv(
      backend,
      label === "no service key"
        ? { SUPABASE_SERVICE_ROLE_KEY: "" }
        : { INVITE_ADMIN_OWNER_USER_ID: undefined },
    );
    const reply = await callEndpoint(backend, post({ action: "list" }, OWNER_TOKEN), env);
    assert.equal(reply.status, 404, label);
    replies.push(reply.text);
  }
  assert.equal(new Set(replies).size, 1, "every refusal is byte-identical");
  assert.equal(replies[0], '{"error":"not_found"}');
  assert.ok(
    backend.requests.every((line) => line === "GET /auth/v1/user"),
    `only the identity check ran: ${backend.requests.join(", ")}`,
  );
  assert.equal(backend.users.size, 1);
});

test("the owner lists, invites, resends, disables, enables and removes through the endpoint", async () => {
  const backend = fakeBackend();
  const listed = await callEndpoint(backend, post({ action: "list" }, OWNER_TOKEN));
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get("cache-control"), "no-store");
  assert.equal(listed.body.invitees.length, 1);

  const invited = await callEndpoint(
    backend,
    post({ action: "invite", email: "web@example.test" }, OWNER_TOKEN),
  );
  assert.equal(invited.status, 200);
  assert.equal(invited.body.created, true);
  assert.equal(invited.body.codeRequest, "sent");
  const { userId } = invited.body;

  const twice = await callEndpoint(
    backend,
    post({ action: "invite", email: "WEB@example.test" }, OWNER_TOKEN),
  );
  assert.equal(twice.body.created, false);
  assert.equal(
    (await callEndpoint(backend, post({ action: "resend", userId }, OWNER_TOKEN))).status,
    200,
  );

  const unconfirmed = await callEndpoint(backend, post({ action: "disable", userId }, OWNER_TOKEN));
  assert.equal(unconfirmed.status, 400);
  assert.equal(unconfirmed.body.error, "confirmation_required");

  const disabled = await callEndpoint(
    backend,
    post({ action: "disable", userId, confirm: "web@example.test" }, OWNER_TOKEN),
  );
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.gateway, "listed");
  const blocked = await callEndpoint(
    backend,
    post({ action: "invite", email: "web@example.test" }, OWNER_TOKEN),
  );
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error, "disabled");
  assert.equal(
    (await callEndpoint(backend, post({ action: "enable", userId }, OWNER_TOKEN))).status,
    200,
  );

  const self = await callEndpoint(
    backend,
    post({ action: "remove", userId: backend.ownerId, confirm: "owner@example.test" }, OWNER_TOKEN),
  );
  assert.equal(self.status, 409);
  assert.equal(self.body.error, "self");

  const removed = await callEndpoint(
    backend,
    post({ action: "remove", email: "web@example.test", confirm: "web@example.test" }, OWNER_TOKEN),
  );
  assert.equal(removed.status, 200);
  assert.equal(backend.users.has(userId), false);

  const badBody = await callEndpoint(backend, post("{not json", OWNER_TOKEN));
  assert.equal(badBody.status, 400);
  const badType = await callEndpoint(
    backend,
    post({ action: "list" }, OWNER_TOKEN, { contentType: "text/plain" }),
  );
  assert.equal(badType.status, 400);
  const badEmail = await callEndpoint(
    backend,
    post({ action: "invite", email: "nope" }, OWNER_TOKEN),
  );
  assert.equal(badEmail.body.error, "invalid_email");
});

test("endpoint replies and audit logs never carry the service key, KV token, password or bearer", async () => {
  const backend = fakeBackend();
  const outputs = [];
  const calls = [
    { action: "list" },
    { action: "invite", email: "audit@example.test" },
    { action: "resend", email: "audit@example.test" },
    { action: "disable", email: "audit@example.test", confirm: "audit@example.test" },
    { action: "enable", email: "audit@example.test" },
    { action: "remove", email: "audit@example.test", confirm: "audit@example.test" },
    { action: "explode" },
  ];
  for (const body of calls) {
    const reply = await callEndpoint(backend, post(body, OWNER_TOKEN));
    outputs.push(reply.text, ...reply.logs, JSON.stringify([...reply.headers]));
  }
  const failing = fakeBackend({ failPath: "/rest/v1/accounts" });
  const failed = await callEndpoint(
    failing,
    post({ action: "list" }, OWNER_TOKEN),
    serverEnv(failing),
  );
  assert.equal(failed.status, 502);
  assert.equal(
    failed.text,
    '{"error":"upstream"}',
    "the upstream body (which echoes a key) is dropped",
  );
  outputs.push(failed.text, ...failed.logs);

  const everything = outputs.join("\n");
  assertNoSecrets(everything, "endpoint output");
  const auditLines = outputs.filter((line) => line.includes('"event":"invite_admin"'));
  assert.equal(auditLines.length, 7, "one audit line per operation that reached the core");
  assert.ok(auditLines.every((line) => !line.includes("audit@example.test")));
});

// --- CLI ------------------------------------------------------------------------------

function cliIo(
  backend,
  { env = {}, status = { API_URL: API, SERVICE_ROLE_KEY: SERVICE_KEY, ANON_KEY } } = {},
) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      env,
      fetchImpl: backend.fetchImpl,
      readLocalStatus: () => {
        if (status instanceof Error) throw status;
        return status;
      },
      readDotEnv: () => ({}),
      randomSecret: () => RANDOM_SECRET,
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    },
  };
}

test("the CLI refuses without the owner's service-role key, before any network call", async () => {
  const backend = fakeBackend();
  for (const [argv, options] of [
    [["list"], { status: { API_URL: API } }],
    [["list"], { status: new Error("stack down") }],
    [["--hosted", "invite", "--email", "x@example.test"], { env: { SUPABASE_URL: API } }],
    [
      ["--hosted", "remove", "--user-id", backend.ownerId, "--confirm", "owner@example.test"],
      { env: { SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY } },
    ],
  ]) {
    const { io, out, err } = cliIo(backend, options);
    assert.equal(await runCli(argv, io), 1);
    assert.deepEqual(out, []);
    assert.equal(JSON.parse(err.join("")).error, "not_configured");
    assertNoSecrets(err.join(""), "CLI refusal");
  }
  assert.deepEqual(backend.requests, []);
  assert.equal(backend.users.size, 1);
});

test("the CLI drives invite, list, disable and remove on the local stack and prints no secret", async () => {
  const backend = fakeBackend();
  const run = async (argv, env = {}) => {
    const { io, out, err } = cliIo(backend, { env });
    const code = await runCli(argv, io);
    assertNoSecrets(out.join("") + err.join(""), `CLI ${argv[0]}`);
    return { code, result: out.length ? JSON.parse(out.join("")) : null, err: err.join("") };
  };
  const invited = await run(["invite", "--email", "Cli@Example.test"]);
  assert.equal(invited.code, 0);
  assert.equal(invited.result.created, true);
  assert.match(invited.err, /"op":"invite","actor":"cli:local"/);
  assert.equal(
    (await run(["invite", "--email", "cli@example.test", "--no-send"])).result.created,
    false,
  );
  assert.equal((await run(["list"])).result.invitees.length, 2);

  const refused = await run(["disable", "--email", "cli@example.test"]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /confirmation_required/);
  assert.equal(
    (await run(["disable", "--email", "cli@example.test", "--confirm", "cli@example.test"])).code,
    0,
  );
  assert.equal(backend.markers.has(invited.result.userId), false);
  const self = await run(
    ["remove", "--user-id", backend.ownerId, "--confirm", "owner@example.test"],
    { INVITE_ADMIN_OWNER_USER_ID: backend.ownerId },
  );
  assert.match(self.err, /"error":"self"/);
  assert.equal(
    (await run(["remove", "--email", "cli@example.test", "--confirm", "cli@example.test"])).code,
    0,
  );
  assert.equal(backend.users.has(invited.result.userId), false);
});

test("the CLI rejects unknown commands and flags", () => {
  assert.throws(() => parseArgs([]), /command is required/);
  assert.throws(() => parseArgs(["list", "--password", "x"]), /unknown argument/);
  assert.throws(() => parseArgs(["invite", "--email"]), /needs a value/);
  assert.deepEqual(parseArgs(["--hosted", "invite", "--email", "a@b.co", "--no-send"]), {
    command: "invite",
    options: { hosted: true, sendCode: false, showLink: false, email: "a@b.co" },
  });
});

test("the CLI --hosted mode reads owner id and Cloudflare KV settings from .env.local", () => {
  const dotEnv = {
    SUPABASE_URL: API,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    SUPABASE_ANON_KEY: ANON_KEY,
    INVITE_ADMIN_OWNER_USER_ID: "11111111-1111-4111-8111-111111111111",
    CLOUDFLARE_ACCOUNT_ID: "file-acct",
    CLOUDFLARE_API_TOKEN: CF_TOKEN,
    GATEWAY_KV_NAMESPACE_ID: "file-ns",
  };
  const fromFile = resolveConfig({
    hosted: true,
    env: {},
    readLocalStatus: () => ({}),
    readDotEnv: () => dotEnv,
  });
  assert.equal(fromFile.ownerUserId, dotEnv.INVITE_ADMIN_OWNER_USER_ID);
  assert.deepEqual(fromFile.kv, {
    accountId: "file-acct",
    apiToken: CF_TOKEN,
    namespaceId: "file-ns",
  });

  // Explicit environment variables override .env.local.
  const overridden = resolveConfig({
    hosted: true,
    env: {
      INVITE_ADMIN_OWNER_USER_ID: "22222222-2222-4222-8222-222222222222",
      CLOUDFLARE_ACCOUNT_ID: "env-acct",
    },
    readLocalStatus: () => ({}),
    readDotEnv: () => dotEnv,
  });
  assert.equal(overridden.ownerUserId, "22222222-2222-4222-8222-222222222222");
  assert.equal(overridden.kv.accountId, "env-acct");

  // Local mode never reads hosted .env.local settings.
  const local = resolveConfig({
    hosted: false,
    env: {},
    readLocalStatus: () => ({ API_URL: API, SERVICE_ROLE_KEY: SERVICE_KEY, ANON_KEY }),
    readDotEnv: () => dotEnv,
  });
  assert.equal(local.ownerUserId, undefined);
  assert.equal(local.kv, undefined);
});

// --- Browser boundary -------------------------------------------------------------------

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.(tsx?|mjs|js)$/.test(name)) files.push(path);
  }
  return files;
}

test("server-only names cannot reach the browser bundle", () => {
  const viteConfig = readFileSync(join(repoRoot, "apps", "web", "vite.config.ts"), "utf8");
  const prefixes = JSON.parse(
    viteConfig.match(/envPrefix:\s*(\[[^\]]*\])/)[1].replaceAll("'", '"'),
  );
  for (const name of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "INVITE_ADMIN_OWNER_USER_ID",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "GATEWAY_KV_NAMESPACE_ID",
  ]) {
    assert.ok(
      !prefixes.some((prefix) => name.startsWith(prefix)),
      `${name} would be inlined into the client`,
    );
  }
  const appDir = join(repoRoot, "apps", "web", "app");
  const readers = walk(appDir).filter(
    (file) => !/\.test\.tsx?$/.test(file) && readFileSync(file, "utf8").includes("SERVICE_ROLE"),
  );
  assert.deepEqual(
    readers.map((file) => file.slice(appDir.length + 1)),
    [],
    "no app module names the service role; the core lives in supabase/functions/_shared",
  );
  const importers = walk(appDir).filter((file) =>
    /from ['"][^'"]*supabase\/functions/.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(
    importers.map((file) => file.slice(appDir.length + 1)),
    ["lib/invite-admin.server.ts"],
    "only the .server module (blocked from client imports) reaches the core",
  );
});
