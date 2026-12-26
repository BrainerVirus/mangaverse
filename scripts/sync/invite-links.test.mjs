// Behavior tests for invite links: the owner makes one, the web app's server looks at it and uses
// it. In-memory fake only. The database's rules are in supabase/tests/03_invite_test.sql.
//
// Run: node --test scripts/sync/invite-links.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  createInviteRateLimiter,
  handleAccountsRequest,
} from "../../supabase/functions/accounts/handler.ts";
import {
  ANON_KEY,
  API,
  OWNER_TOKEN,
  RANDOM_SECRET,
  RESEND_KEY,
  SECRET_API_KEY,
  TOKEN_HASH,
  assertNoSecrets,
  fakeBackend,
} from "./invite-admin-fixture.mjs";
import { runCli } from "./manage-invites.mjs";

const SITE = "https://reader.example.test";
const GUEST = "guest@example.test";

async function call(
  backend,
  path,
  body,
  { token, env = {}, headers = {}, inviteRateLimiter } = {},
) {
  const logs = [];
  const limiter = inviteRateLimiter ?? (backend.inviteRateLimiter ??= createInviteRateLimiter());
  const response = await handleAccountsRequest(
    new Request(`https://proj.supabase.co/functions/v1${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    {
      SUPABASE_URL: API,
      SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: ANON_KEY }),
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_API_KEY }),
      INVITE_ADMIN_OWNER_USER_ID: backend.ownerId,
      SITE_URL: `${SITE}/`,
      RESEND_API_KEY: RESEND_KEY,
      INVITE_EMAIL_FROM: "MangaVerse <noreply@example.test>",
      ...env,
    },
    {
      fetchImpl: backend.fetchImpl,
      log: (line) => logs.push(line),
      randomSecret: () => RANDOM_SECRET,
      inviteRateLimiter: limiter,
    },
  );
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
    logs: logs.join("\n"),
  };
}

const owner = (backend, body, env) =>
  call(backend, "/accounts", body, { token: OWNER_TOKEN, ...(env ? { env } : {}) });
const visit = (backend, action, token) => call(backend, "/accounts/invite", { action, token });
const tokenOf = (reply) => new URL(reply.body.link.url).hash.slice(1);

test("inviting makes one link, emails it, and keeps only its hash", async () => {
  const backend = fakeBackend();
  const invited = await owner(backend, { action: "invite", email: GUEST });
  assert.equal(invited.status, 200);
  assert.equal(invited.body.codeRequest, "skipped");
  assert.equal(invited.body.link.email, "sent");
  assert.match(invited.body.link.url, /^https:\/\/reader\.example\.test\/invite#[\w-]{43}$/);
  assert.deepEqual(backend.otpRequests, [], "a link replaces the code");

  const token = tokenOf(invited);
  assert.equal(backend.invites[0].hash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!invited.logs.includes(token), "the link is not logged");
  assertNoSecrets(JSON.stringify(invited), "the invite reply");

  const [mail] = backend.mails;
  assert.deepEqual(mail.to, [GUEST]);
  for (const part of [mail.html, mail.text]) {
    assert.ok(part.includes(invited.body.link.url));
    assert.ok(part.includes("31 Dec 2026"));
    assert.doesNotMatch(part, /\{\{/);
    assert.ok(!part.includes(GUEST), "a forwarded email names nobody");
  }
  assert.doesNotMatch(mail.html, /<img|<script|<link/i, "nothing to track or load");
});

test("looking at a link never uses it; using it works once", async () => {
  const backend = fakeBackend();
  const token = tokenOf(await owner(backend, { action: "invite", email: GUEST }));
  for (let look = 0; look < 3; look += 1) {
    assert.deepEqual((await visit(backend, "peek", token)).body, {
      status: "open",
      email: GUEST,
      expiresAt: "2026-12-31T10:00:00+00:00",
    });
  }
  const both = await Promise.all([
    visit(backend, "redeem", token),
    visit(backend, "redeem", token),
  ]);
  assert.deepEqual(both.map((reply) => reply.body.status).sort(), ["gone", "open"]);
  assert.equal(both.find((reply) => reply.body.status === "open").body.tokenHash, TOKEN_HASH);
  assert.deepEqual((await visit(backend, "peek", token)).body, { status: "gone" });
});

test("unknown, malformed, replaced and disabled links all look the same", async () => {
  const backend = fakeBackend();
  const invited = await owner(backend, { action: "invite", email: GUEST });
  const first = tokenOf(invited);
  const second = tokenOf(await owner(backend, { action: "resend", email: GUEST }));
  assert.notEqual(first, second);
  for (const token of [first, "A".repeat(43), "short", "", "' or 1=1 --"]) {
    for (const action of ["peek", "redeem"]) {
      const reply = await visit(backend, action, token);
      assert.equal(reply.status, 200);
      assert.deepEqual(reply.body, { status: "gone" }, `${action} ${token}`);
    }
  }
  await owner(backend, { action: "disable", userId: invited.body.userId, confirm: GUEST });
  assert.deepEqual((await visit(backend, "redeem", second)).body, { status: "gone" });
  await owner(backend, { action: "enable", userId: invited.body.userId });
  assert.deepEqual((await visit(backend, "redeem", second)).body, { status: "gone" });
});

test("a link that could not sign anyone in works again", async () => {
  const backend = fakeBackend();
  const token = tokenOf(await owner(backend, { action: "invite", email: GUEST }));
  const real = backend.fetchImpl;
  backend.fetchImpl = (url, init) =>
    String(url).includes("generate_link")
      ? Promise.resolve(new Response("{}", { status: 500 }))
      : real(url, init);
  const failed = await visit(backend, "redeem", token);
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.body, { error: "upstream" });
  backend.fetchImpl = real;
  assert.equal((await visit(backend, "redeem", token)).body.status, "open");
});

test("somebody who has signed in gets a code, not a link", async () => {
  const backend = fakeBackend();
  const reply = await owner(backend, { action: "resend", userId: backend.ownerId });
  assert.deepEqual(reply.body, { userId: backend.ownerId, codeRequest: "sent" });
  assert.equal(backend.invites.length, 0);
});

test("the link survives an email that was not sent", async () => {
  const cases = [
    [{ mailStatus: 429 }, {}, "rate_limited"],
    [{ mailStatus: 500 }, {}, "failed"],
    [{}, { RESEND_API_KEY: undefined }, "not_configured"],
  ];
  for (const [options, env, outcome] of cases) {
    const backend = fakeBackend(options);
    const invited = await owner(backend, { action: "invite", email: GUEST }, env);
    assert.equal(invited.body.link.email, outcome);
    assert.equal((await visit(backend, "peek", tokenOf(invited))).body.status, "open");
  }
  const byHand = fakeBackend();
  const copied = await owner(byHand, { action: "invite", email: GUEST, sendCode: false });
  assert.equal(copied.body.link.email, "skipped");
  assert.deepEqual(byHand.mails, []);
});

test("the public path does nothing else", async () => {
  const backend = fakeBackend();
  assert.equal((await visit(backend, "list", "A".repeat(43))).status, 400);
  assert.equal((await call(backend, "/accounts/invite", { action: "peek" })).status, 400);
  const closed = await call(
    backend,
    "/accounts/invite",
    { action: "peek", token: "A".repeat(43) },
    { env: { SITE_URL: undefined } },
  );
  assert.equal(closed.status, 404);
  assert.deepEqual(backend.requests, []);
});

test("the CLI prints a link only when asked", async () => {
  const backend = fakeBackend();
  const run = async (...argv) => {
    const out = [];
    const code = await runCli(argv, {
      env: { SITE_URL: SITE },
      fetchImpl: backend.fetchImpl,
      readLocalStatus: () => ({ API_URL: API, SERVICE_ROLE_KEY: SECRET_API_KEY, ANON_KEY }),
      readDotEnv: () => ({}),
      randomSecret: () => RANDOM_SECRET,
      stdout: (text) => out.push(text),
      stderr: (text) => out.push(text),
    });
    assert.equal(code, 0);
    return out.join("");
  };
  assert.doesNotMatch(await run("invite", "--email", GUEST), /\/invite#/);
  assert.match(await run("resend", "--email", GUEST, "--show-link"), /\/invite#[\w-]{43}/);
});

test("the public invite lookup rate-limits rapid bursts with 429 and Retry-After without logging IPs", async () => {
  const backend = fakeBackend();
  const token = tokenOf(await owner(backend, { action: "invite", email: GUEST }));
  let clock = 1_700_000_000_000;
  const inviteRateLimiter = createInviteRateLimiter({ now: () => clock });
  const ip = "203.0.113.42";
  backend.requests.length = 0;

  let accepted = 0;
  let limited = 0;
  for (let i = 0; i < 120; i += 1) {
    const reply = await call(
      backend,
      "/accounts/invite",
      { action: "peek", token },
      { headers: { "cf-connecting-ip": ip }, inviteRateLimiter },
    );
    assert.equal(reply.logs.includes(ip), false, "raw IP is never logged");
    assert.equal(JSON.stringify(reply.body).includes(ip), false, "raw IP is never returned");
    if (reply.status === 200) {
      accepted += 1;
    } else {
      assert.equal(reply.status, 429);
      assert.deepEqual(reply.body, { error: "rate_limited" });
      assert.equal(reply.headers.get("cache-control"), "no-store");
      const retryAfter = Number(reply.headers.get("retry-after"));
      assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1);
      limited += 1;
    }
  }
  assert.equal(accepted, 20);
  assert.equal(limited, 100);
  assert.equal(backend.requests.length, 40);

  const other = await call(
    backend,
    "/accounts/invite",
    { action: "peek", token },
    { headers: { "cf-connecting-ip": "198.51.100.7" }, inviteRateLimiter },
  );
  assert.equal(other.status, 200);

  clock += 5_000;
  const resumed = await call(
    backend,
    "/accounts/invite",
    { action: "peek", token },
    { headers: { "cf-connecting-ip": ip }, inviteRateLimiter },
  );
  assert.equal(resumed.status, 200);

  let globalClock = 1_700_000_000_000;
  const globalLimiter = createInviteRateLimiter({
    maxRequests: 5,
    globalMaxRequests: 12,
    maxEntries: 8,
    now: () => globalClock,
  });
  let globalOk = 0;
  let global429 = 0;
  for (let i = 0; i < 30; i += 1) {
    const reply = await call(
      backend,
      "/accounts/invite",
      { action: "peek", token },
      { headers: { "x-forwarded-for": `198.51.100.${i + 1}` }, inviteRateLimiter: globalLimiter },
    );
    if (reply.status === 200) globalOk += 1;
    else {
      assert.equal(reply.status, 429);
      global429 += 1;
    }
  }
  assert.equal(globalOk, 12);
  assert.equal(global429, 18);

  const spoofLimiter = createInviteRateLimiter({
    maxRequests: 2,
    globalMaxRequests: 20,
    now: () => clock,
  });
  for (let i = 0; i < 3; i += 1) {
    const reply = await call(
      backend,
      "/accounts/invite",
      { action: "peek", token },
      {
        headers: {
          "x-vercel-forwarded-for": `198.51.100.${i + 1}`,
          "x-forwarded-for": `192.0.2.${i + 1}, 203.0.113.88`,
        },
        inviteRateLimiter: spoofLimiter,
      },
    );
    assert.equal(reply.status, i < 2 ? 200 : 429);
  }
});
