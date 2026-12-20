/**
 * Single-flight for per-session authorization: concurrent cache misses for one
 * (issuer, sub, sid) share a single session_state + accounts Supabase pair, while
 * negative outcomes and verifier outages still clean up the in-flight map in
 * `finally` so a later request re-asks instead of reusing a stale promise.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { createAuthVerifier } from "../src/auth.ts";
import {
  createClock,
  createFakeFetch,
  createKeys,
  mintToken,
  SUPABASE,
  USER_ID,
} from "./harness.mjs";

const ENV = { SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: "test-anon-key" };

function countingFetch(options) {
  const base = createFakeFetch(options);
  const counts = { sessionState: 0, accounts: 0, jwks: 0 };
  let gate = null;
  const fetchImpl = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(`${SUPABASE}/auth/v1/.well-known/jwks.json`)) counts.jwks += 1;
    const sessionState = url.startsWith(`${SUPABASE}/rest/v1/rpc/session_state`);
    const accounts = url.startsWith(`${SUPABASE}/rest/v1/accounts`);
    if (sessionState) counts.sessionState += 1;
    if (accounts) counts.accounts += 1;
    if (gate !== null && (sessionState || accounts)) await gate;
    return base.fetchImpl(input, init);
  };
  return {
    fetchImpl,
    counts,
    hold() {
      let release;
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        gate = null;
        release();
      };
    },
  };
}

async function until(predicate, label) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function tokenFor(keys, clock, sessionId = "sess-test-0001") {
  return mintToken(keys, {
    sub: USER_ID,
    exp: Math.floor(clock.now() / 1000) + 3600,
    session_id: sessionId,
  });
}

async function verifierFor(keys, clock, options) {
  options.jwks = keys.jwks;
  const fetch = countingFetch(options);
  const verifier = createAuthVerifier({
    env: ENV,
    deps: { fetchImpl: fetch.fetchImpl, now: clock.now },
  });
  return { verifier, fetch };
}

test("concurrent cold misses for one session collapse to one session_state + accounts pair", async () => {
  const keys = await createKeys();
  const clock = createClock();
  const { verifier, fetch } = await verifierFor(keys, clock, {});
  const token = await tokenFor(keys, clock);
  const authorization = `Bearer ${token}`;
  const release = fetch.hold();

  const first = verifier.verify(authorization);
  await until(() => fetch.counts.sessionState === 1, "first session_state call");
  const concurrent = [verifier.verify(authorization), verifier.verify(authorization)];
  // Let the other two clear signature verification and reach the in-flight check.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fetch.counts.sessionState, 1);
  assert.equal(fetch.counts.accounts, 0);

  release();
  const outcomes = await Promise.all([first, ...concurrent]);
  for (const outcome of outcomes) {
    assert.deepEqual(outcome, { ok: true, userId: USER_ID, sessionId: "sess-test-0001" });
  }
  assert.equal(fetch.counts.sessionState, 1);
  assert.equal(fetch.counts.accounts, 1);
  assert.equal(fetch.counts.jwks, 1);
});

test("a shared revoked outcome is cleaned up and re-asked after the negative TTL expires", async () => {
  const keys = await createKeys();
  const clock = createClock();
  const options = { sessionState: "revoked" };
  const { verifier, fetch } = await verifierFor(keys, clock, options);
  const token = await tokenFor(keys, clock);
  const authorization = `Bearer ${token}`;
  const release = fetch.hold();

  const first = verifier.verify(authorization);
  await until(() => fetch.counts.sessionState === 1, "first revoked session_state call");
  const concurrent = [verifier.verify(authorization), verifier.verify(authorization)];
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fetch.counts.sessionState, 1);
  assert.equal(fetch.counts.accounts, 0);

  release();
  const outcomes = await Promise.all([first, ...concurrent]);
  for (const outcome of outcomes) {
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 403);
    assert.equal(outcome.error, "session_revoked");
  }
  assert.equal(fetch.counts.sessionState, 1);
  assert.equal(fetch.counts.accounts, 0);

  // The negative cache is trusted only for NEGATIVE_CACHE_MS (5 s); the settled
  // promise must not be reused after its entry was removed in `finally`.
  clock.advance(5_001);
  options.sessionState = "active";
  const fresh = await verifier.verify(authorization);
  assert.deepEqual(fresh, { ok: true, userId: USER_ID, sessionId: "sess-test-0001" });
  assert.equal(fetch.counts.sessionState, 2);
  assert.equal(fetch.counts.accounts, 1);
});

test("a transient verifier outage is shared but never cached, and the next request retries", async () => {
  const keys = await createKeys();
  const clock = createClock();
  const options = { sessionState: "unreachable" };
  const { verifier, fetch } = await verifierFor(keys, clock, options);
  const token = await tokenFor(keys, clock);
  const authorization = `Bearer ${token}`;
  const release = fetch.hold();

  const first = verifier.verify(authorization);
  await until(() => fetch.counts.sessionState === 1, "first failed session_state call");
  const concurrent = [verifier.verify(authorization), verifier.verify(authorization)];
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fetch.counts.sessionState, 1);

  release();
  const outcomes = await Promise.all([first, ...concurrent]);
  for (const outcome of outcomes) {
    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 503);
    assert.equal(outcome.error, "auth_unavailable");
  }
  assert.equal(fetch.counts.sessionState, 1);

  options.sessionState = "active";
  const retried = await verifier.verify(authorization);
  assert.deepEqual(retried, { ok: true, userId: USER_ID, sessionId: "sess-test-0001" });
  assert.equal(fetch.counts.sessionState, 2);
  assert.equal(fetch.counts.accounts, 1);
});

test("sessions of the same user never share one in-flight authorization", async () => {
  const keys = await createKeys();
  const clock = createClock();
  const { verifier, fetch } = await verifierFor(keys, clock, {});
  const tokenA = await tokenFor(keys, clock, "sess-a-0001");
  const tokenB = await tokenFor(keys, clock, "sess-b-0002");
  const release = fetch.hold();

  const first = verifier.verify(`Bearer ${tokenA}`);
  await until(() => fetch.counts.sessionState === 1, "session A session_state call");
  const second = verifier.verify(`Bearer ${tokenB}`);
  await until(() => fetch.counts.sessionState === 2, "session B's own session_state call");

  release();
  const [outcomeA, outcomeB] = await Promise.all([first, second]);
  assert.deepEqual(outcomeA, { ok: true, userId: USER_ID, sessionId: "sess-a-0001" });
  assert.deepEqual(outcomeB, { ok: true, userId: USER_ID, sessionId: "sess-b-0002" });
  assert.equal(fetch.counts.sessionState, 2);
  assert.equal(fetch.counts.accounts, 2);
});
