/**
 * S5 per-session revocation at the gateway: the positive cache is keyed by
 * (issuer, sub, sid), a revoked session is refused within the stated bounds,
 * verifier outages fail closed, and the KV disabled-sessions list is the
 * emergency kill. Session state is stubbed per harness; two sessions of one
 * user are told apart only by their `session_id` claims.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  createHarness,
  kvStub,
  mintToken,
  targetRequest,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";

const MANGADEX = "https://api.mangadex.org/manga?limit=1";

async function sessionToken(harness, sessionId) {
  return mintToken(harness.keys, {
    sub: USER_ID,
    exp: Math.floor(harness.clock.now() / 1000) + 3600,
    session_id: sessionId,
  });
}

test("a revoked session is refused 403 session_revoked with no upstream call", async () => {
  const harness = await createHarness({ sessionState: "revoked" });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "session_revoked");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("the cache is keyed by session: revoking B does not refuse A (same user)", async () => {
  const harness = await createHarness({});
  const tokenA = await sessionToken(harness, "sess-a-0001");
  const tokenB = await sessionToken(harness, "sess-b-0002");
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenA))).status, 200);
  // B flips to revoked server-side; its own key has no positive entry.
  harness.fakeOptions.sessionState = "revoked";
  const refusedB = await harness.gateway.handle(targetRequest(MANGADEX, tokenB));
  assert.equal(refusedB.status, 403);
  assert.equal((await refusedB.json()).error, "session_revoked");
  // A rides its positive cache entry (<=30s bound) and still works.
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenA))).status, 200);
});

test("a positive entry expires within 30s: revocation then lands for A too", async () => {
  const harness = await createHarness({});
  const tokenA = await sessionToken(harness, "sess-a-0001");
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenA))).status, 200);
  harness.fakeOptions.sessionState = "revoked";
  // Still inside the positive bound: cached admission stands.
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenA))).status, 200);
  harness.clock.advance(30_001);
  const refused = await harness.gateway.handle(targetRequest(MANGADEX, tokenA));
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error, "session_revoked");
});

test("a verifier outage fails closed with 503, never fail-open", async () => {
  const harness = await createHarness({ sessionState: "unreachable" });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_unavailable");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("a 5xx from the session-state RPC also fails closed", async () => {
  const harness = await createHarness({ sessionState: 500 });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_unavailable");
});

test("after server cutover an unregistered session is refused", async () => {
  const harness = await createHarness({ sessionState: "unregistered", sessionRequired: true });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "session_revoked");
});

test("before cutover an unregistered session still passes the marker gate", async () => {
  const harness = await createHarness({ sessionState: "unregistered_compat" });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 200);
});

test("the KV disabled-sessions list kills one session immediately", async () => {
  const harness = await createHarness({
    kv: kvStub({ "disabled-sessions": `${USER_ID}:sess-a-0001` }),
  });
  const tokenA = await sessionToken(harness, "sess-a-0001");
  const tokenB = await sessionToken(harness, "sess-b-0002");
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenA))).status, 404);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, tokenB))).status, 200);
});

test("a token without any session claim is refused after cutover", async () => {
  const harness = await createHarness({ sessionState: "missing_claim", sessionRequired: true });
  const bare = await mintToken(harness.keys, {
    sub: USER_ID,
    exp: Math.floor(harness.clock.now() / 1000) + 3600,
    noSessionId: true,
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, bare));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "session_revoked");
});
