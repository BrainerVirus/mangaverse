import assert from "node:assert/strict";
import test from "node:test";

import {
  createClock,
  createHarness,
  createQuotaNamespace,
  healthRequest,
  kvStub,
  mintToken,
  targetRequest,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";
import {
  createQuotaState,
  domainMatchesHost,
  quotaCheckPark,
  quotaConsumeHost,
  quotaParkProvider,
  quotaReleaseHost,
} from "../src/limits.ts";
import { coverCacheKey, createMetadataCache } from "../src/metadata-cache.ts";
import { quotaConfigFromEnv } from "../src/quota-do.ts";

const SEARCH = "https://api.mangadex.org/manga?limit=1";
const DETAIL =
  "https://api.mangadex.org/manga/manga-1?includes[]=cover_art&includes[]=author&includes[]=artist";
const CHAPTERS =
  "https://api.mangadex.org/manga/manga-1/feed?limit=100&offset=0&order[chapter]=asc";
const PAGES = "https://api.mangadex.org/at-home/server/chapter-1";
const IMAGE = "https://uploads.mangadex.org/data/abc/1.jpg";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function metaRequest(target, token, operation) {
  return targetRequest(target, token, {}, { operation });
}

function upstreamForLimit(calls, limit) {
  const wanted = String(limit);
  return calls.filter((call) => {
    if (!call.url.startsWith("https://api.mangadex.org/manga?")) return false;
    try {
      return new URL(call.url).searchParams.get("limit") === wanted;
    } catch {
      return false;
    }
  }).length;
}

const HIGH_LIMITS = {
  USER_RPM: "1000",
  USER_BURST: "100",
  USER_DAILY_BUDGET: "10000",
  HOST_RPM: "1000",
  HOST_BURST: "100",
  HOST_CONCURRENCY: "100",
};

// --- Smooth token buckets, fairness and concurrency --------------------------

test("limiter config defaults and env overrides stay in bounds", () => {
  const defaults = quotaConfigFromEnv({});
  assert.equal(defaults.userRpm, 1200);
  assert.equal(defaults.userBurst, 240);
  assert.equal(defaults.hostRpm, 240);
  assert.equal(defaults.hostBurst, 12);
  assert.equal(defaults.imageRpm, 2400);
  assert.equal(defaults.imageBurst, 200);
  assert.equal(defaults.hostUserSharePercent, 50);
  assert.equal(defaults.hostConcurrency, 8);
  assert.equal(defaults.hostConcurrencyLeaseMs, 15_000);
  const custom = quotaConfigFromEnv({
    USER_RPM: "30",
    USER_BURST: "4",
    HOST_RPM: "90",
    HOST_BURST: "3",
    IMAGE_RPM: "600",
    IMAGE_BURST: "50",
    HOST_USER_SHARE_PERCENT: "250",
    HOST_CONCURRENCY: "2",
    HOST_CONCURRENCY_LEASE_MS: "8000",
  });
  assert.equal(custom.userRpm, 30);
  assert.equal(custom.userBurst, 4);
  assert.equal(custom.hostRpm, 90);
  assert.equal(custom.hostBurst, 3);
  assert.equal(custom.imageRpm, 600);
  assert.equal(custom.imageBurst, 50);
  assert.equal(custom.hostUserSharePercent, 100);
  assert.equal(custom.hostConcurrency, 2);
  assert.equal(custom.hostConcurrencyLeaseMs, 8000);
});

test("a fresh host bucket allows only the small burst and refills at the steady rate", async () => {
  const harness = await createHarness({
    env: {
      USER_RPM: "1000",
      USER_BURST: "100",
      HOST_RPM: "120",
      HOST_BURST: "4",
      HOST_CONCURRENCY: "100",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));

  const statuses = [];
  for (let index = 0; index < 5; index += 1) statuses.push((await send()).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 429]);
  const limited = await send();
  assert.equal(limited.status, 429);
  const body = await limited.json();
  assert.equal(body.error, "rate_limited");
  assert.equal(body.source, "gateway_quota");
  assert.equal(body.scope, "host_rate");
  assert.equal(body.host, "api.mangadex.org");
  assert.equal(body.endpoint, "api.mangadex.org/manga");
  assert.ok(body.retryAfterMs > 0);
  assert.ok(body.retryAfterSeconds >= 1);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);

  // 120/min = 2 tokens/s on the shared host; the per-account share is 60/min = 1/s.
  harness.clock.advance(1_000);
  assert.equal((await send()).status, 200);
  assert.equal(
    (await harness.gateway.handle(metaRequest(SEARCH, harness.otherToken, "search"))).status,
    200,
  );
  assert.equal(
    (await harness.gateway.handle(metaRequest(SEARCH, harness.otherToken, "search"))).status,
    429,
  );
});

test("a fresh user bucket starts at the bounded user burst, never full rpm", async () => {
  const harness = await createHarness({
    env: {
      USER_RPM: "240",
      USER_BURST: "30",
      HOST_RPM: "1000",
      HOST_BURST: "100",
      HOST_CONCURRENCY: "100",
      USER_DAILY_BUDGET: "1000",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  const statuses = [];
  for (let index = 0; index < 31; index += 1) statuses.push((await send()).status);
  // The burst, not the 240 rpm capacity.
  assert.deepEqual(statuses, [...Array(30).fill(200), 429]);
  const limited = await send();
  const body = await limited.json();
  assert.equal(body.source, "gateway_quota");
  assert.equal(body.scope, "user_rate");
  assert.equal(body.host, "api.mangadex.org");
  assert.equal(body.endpoint, "api.mangadex.org/manga");
  assert.ok(body.retryAfterMs > 0);
  assert.ok(body.retryAfterSeconds >= 1);

  // 240/min = 4 tokens/s = 1 token every 250 ms.
  harness.clock.advance(250);
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
});

test("one account cannot drain the shared host allowance while another still has its share", async () => {
  const harness = await createHarness({
    env: {
      USER_RPM: "1000",
      USER_BURST: "100",
      USER_DAILY_BUDGET: "1000",
      HOST_RPM: "4",
      HOST_BURST: "4",
      HOST_USER_SHARE_PERCENT: "50",
      HOST_CONCURRENCY: "100",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = (token) => harness.gateway.handle(metaRequest(SEARCH, token, "search"));

  const firstUser = [];
  for (let index = 0; index < 4; index += 1) firstUser.push((await send(harness.token)).status);
  // Share rpm = floor(4 * 50%) = 2 (burst 2): the heavy user cannot take all 4.
  assert.deepEqual(firstUser, [200, 200, 429, 429]);
  const shared = await send(harness.token);
  assert.equal((await shared.json()).scope, "host_rate");

  // The other account still has its reserved share of the shared host bucket.
  const secondUser = [];
  for (let index = 0; index < 2; index += 1) {
    secondUser.push((await send(harness.otherToken)).status);
  }
  assert.deepEqual(secondUser, [200, 200]);
  const exhausted = await send(harness.otherToken);
  assert.equal(exhausted.status, 429);
  assert.equal((await exhausted.json()).scope, "host_rate");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 4);
});

test("one user hitting their own cap does not starve another user", async () => {
  const harness = await createHarness({
    env: {
      USER_RPM: "2",
      USER_BURST: "2",
      HOST_RPM: "100",
      HOST_BURST: "100",
      HOST_USER_SHARE_PERCENT: "50",
      HOST_CONCURRENCY: "100",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = (token) => harness.gateway.handle(metaRequest(SEARCH, token, "search"));
  assert.equal((await send(harness.token)).status, 200);
  assert.equal((await send(harness.token)).status, 200);
  assert.equal((await send(harness.token)).status, 429);
  assert.equal((await send(harness.otherToken)).status, 200);
});

test("global per-host concurrency cap refuses excess in-flight fetches and releases leases", async () => {
  let releaseGate;
  const gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  let started = 0;
  let notifyTwo;
  const twoStarted = new Promise((resolve) => {
    notifyTwo = resolve;
  });
  const harness = await createHarness({
    env: {
      ...HIGH_LIMITS,
      HOST_CONCURRENCY: "2",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: async () => {
      started += 1;
      if (started === 2) notifyTwo();
      await gate;
      return jsonResponse({ ok: true });
    },
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));

  const first = send();
  const second = send();
  await twoStarted;
  assert.equal(started, 2);

  const third = await send();
  assert.equal(third.status, 429);
  const thirdBody = await third.json();
  assert.equal(thirdBody.source, "gateway_quota");
  assert.equal(thirdBody.scope, "host_rate");
  assert.equal(started, 2, "the refused request never reached upstream");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 2);

  releaseGate();
  const [firstResponse, secondResponse] = await Promise.all([first, second]);
  assert.equal(firstResponse.status, 200);
  assert.equal(secondResponse.status, 200);
  await firstResponse.text();
  await secondResponse.text();

  harness.clock.advance(0);
  const fourth = await send();
  assert.equal(fourth.status, 200);
  assert.equal(started, 3);
  await fourth.text();
});

test("an abandoned in-flight lease expires so a crashed request cannot deadlock a host", () => {
  const now = 1_780_000_000_000;
  const config = quotaConfigFromEnv({
    USER_RPM: "60",
    HOST_RPM: "120",
    HOST_BURST: "4",
    HOST_CONCURRENCY: "1",
    HOST_CONCURRENCY_LEASE_MS: "5000",
  });
  const state = createQuotaState(now);
  const first = quotaConsumeHost(state, config, {
    host: "api.mangadex.org",
    endpoint: "api.mangadex.org/manga",
    userId: "user-1",
    providerId: "mangadex",
    now,
  });
  assert.equal(first.ok, true);
  const blocked = quotaConsumeHost(state, config, {
    host: "api.mangadex.org",
    endpoint: "api.mangadex.org/manga",
    userId: "user-2",
    providerId: "mangadex",
    now: now + 100,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.kind, "host_rate");
  assert.ok(blocked.retryAfterMs > 0 && blocked.retryAfterMs <= 1000);

  const recovered = quotaConsumeHost(state, config, {
    host: "api.mangadex.org",
    endpoint: "api.mangadex.org/manga",
    userId: "user-2",
    providerId: "mangadex",
    now: now + 5_001,
  });
  assert.equal(recovered.ok, true);
  quotaReleaseHost(state, "api.mangadex.org", recovered.leaseId, now + 5_100);
  quotaReleaseHost(state, "api.mangadex.org", recovered.leaseId, now + 5_200);
});

// --- Short burst holds --------------------------------------------------------

test("a cold Discover burst is held through short waits instead of refused", async () => {
  const waits = [];
  const clock = createClock();
  const harness = await createHarness({
    clock,
    sleep: async (ms) => {
      waits.push(ms);
      clock.advance(ms);
    },
    env: {
      HEALTH_TOKEN: "hold-health",
      USER_RPM: "240",
      USER_BURST: "30",
      HOST_RPM: "120",
      HOST_BURST: "4",
      HOST_CONCURRENCY: "4",
      QUOTA_HOLD_MS: "3000",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const statuses = [];
  for (let index = 0; index < 7; index += 1) {
    const response = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
    statuses.push(response.status);
    await response.arrayBuffer();
  }
  assert.deepEqual(statuses, Array(7).fill(200));
  assert.ok(waits.length > 0);
  assert.ok(waits.every((ms) => ms <= 3_000));
  const health = await harness.gateway.handle(healthRequest("hold-health"));
  assert.equal((await health.json()).refusals.gateway_quota, undefined, "a hold is not a refusal");
});

test("a turn at most a second away is granted with its lease, a later one is asked for again", () => {
  const now = Date.parse("2026-09-01T00:00:00Z");
  const config = quotaConfigFromEnv({
    HOST_RPM: "240",
    HOST_BURST: "1",
    HOST_USER_SHARE_PERCENT: "100",
    HOST_CONCURRENCY: "8",
    HOST_CONCURRENCY_LEASE_MS: "5000",
  });
  const state = createQuotaState(now);
  const host = "api.mangadex.org";
  const ask = (at, holdMs) =>
    quotaConsumeHost(state, config, {
      host,
      endpoint: "api.mangadex.org/manga",
      userId: "user-1",
      providerId: "mangadex",
      now: at,
      holdMs,
    });

  const turns = Array.from({ length: 6 }, () => ask(now, 5_000));
  assert.deepEqual(
    turns.map((turn) => (turn.ok ? turn.waitMs : `refused ${turn.retryAfterMs}`)),
    [0, 250, 500, 750, 1_000, "refused 1250"],
  );
  assert.equal(new Set(turns.slice(0, 5).map((turn) => turn.leaseId)).size, 5);
  assert.equal(ask(now, 0).ok, false, "nobody waits who did not offer to");

  // The lease covers the wait and the whole request after it.
  const expiries = Object.values(state.hostInFlight[host]).map((at) => at - now);
  assert.deepEqual(expiries, [5_000, 5_250, 5_500, 5_750, 6_000]);
});

test("a held metadata burst does not ask for its turns again", async () => {
  const env = {
    USER_RPM: "1200",
    USER_BURST: "240",
    HOST_RPM: "240",
    HOST_BURST: "4",
    HOST_USER_SHARE_PERCENT: "100",
    HOST_CONCURRENCY: "8",
    QUOTA_HOLD_MS: "5000",
    METADATA_CACHE_TTL_MS: "0",
  };
  const { namespace } = createQuotaNamespace(env);
  const actions = [];
  const waiting = [];
  const clock = createClock();
  const start = clock.now();
  const harness = await createHarness({
    clock,
    env,
    quotaNamespace: {
      idFromName: (name) => namespace.idFromName(name),
      get: (id) => ({
        fetch: async (request) => {
          actions.push((await request.clone().json()).action);
          return namespace.get(id).fetch(request);
        },
      }),
    },
    sleep: (ms) => new Promise((wake) => waiting.push({ at: clock.now() + ms, wake })),
    handler: () => jsonResponse({ ok: true }),
  });
  let answered = 0;
  const requests = Array.from({ length: 8 }, async (_, index) => {
    const target = `https://api.mangadex.org/manga?limit=${index + 1}`;
    const response = await harness.gateway.handle(metaRequest(target, harness.token, "search"));
    await response.arrayBuffer();
    answered += 1;
    return response.status;
  });
  const giveUp = Date.now() + 2_000;
  const settled = async () => {
    while (Date.now() < giveUp && answered + waiting.length < 8) await new Promise(setImmediate);
  };
  await settled();
  assert.equal(waiting.length, 4);
  while (waiting.length > 0) {
    waiting.sort((left, right) => left.at - right.at);
    const next = waiting.shift();
    clock.advance(Math.max(0, next.at - clock.now()));
    next.wake();
    await settled();
  }
  assert.deepEqual(await Promise.all(requests), Array(8).fill(200));
  assert.equal(clock.now() - start, 1_000);
  const count = (name) => actions.filter((action) => action === name).length;
  assert.equal(count("admit"), 8);
  assert.equal(count("host"), 0, "nobody asks for a turn again");
  assert.equal(count("park_check"), 4, "whoever waited looks at the source once more");
  assert.equal(count("release"), 8);
});

test("a hold is bounded and never waits out an upstream park", async () => {
  const waits = [];
  const clock = createClock();
  const options = {
    clock,
    sleep: async (ms) => {
      waits.push(ms);
      clock.advance(ms);
    },
    handler: () => jsonResponse({ ok: true }),
  };
  const slow = await createHarness({
    ...options,
    env: { ...HIGH_LIMITS, USER_RPM: "1", USER_BURST: "1", QUOTA_HOLD_MS: "3000" },
  });
  const send = (harness) => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  await (await send(slow)).arrayBuffer();
  assert.equal((await send(slow)).status, 429);
  assert.deepEqual(waits, [], "a 60 s wait is refused at once");

  const parked = await createHarness({
    ...options,
    env: { ...HIGH_LIMITS, QUOTA_HOLD_MS: "3000", METADATA_CACHE_TTL_MS: "0" },
    handler: () => new Response("slow down", { status: 429, headers: { "retry-after": "1" } }),
  });
  assert.equal((await send(parked)).status, 429);
  const second = await send(parked);
  assert.equal(second.status, 429);
  assert.equal((await second.json()).scope, "endpoint_parked");
  assert.deepEqual(waits, []);
});

test("MangaDex image fetches never forward the page's Origin or Referer", async () => {
  const cover = "https://uploads.mangadex.org/covers/manga-1/cover.jpg";
  const page = "https://node-1.mangadex.network/data/hash-1/1-page.jpg";
  const harness = await createHarness({
    env: { ...HIGH_LIMITS },
    handler: () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
  });
  for (const [target, operation] of [
    [cover, "cover"],
    [page, "page"],
  ]) {
    const response = await harness.gateway.handle(
      targetRequest(
        target,
        harness.token,
        { headers: { origin: "https://app.test", referer: "https://app.test/discover" } },
        { operation },
      ),
    );
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const [call] = harness.calls.filter((entry) => entry.url === target);
    assert.equal(call.headers.get("origin"), null);
    assert.equal(call.headers.get("referer"), null);
  }
});

// --- Metadata cache + single-flight ------------------------------------------

test("metadata cache covers search, detail and chapters, and never pages or images", async () => {
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "45000" },
    handler: (url) => {
      if (url.startsWith("https://uploads.mangadex.org/")) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return jsonResponse({ ok: true });
    },
  });
  const apiCount = () => upstreamCalls(harness.calls, "api.mangadex.org").length;
  const uploadsCount = () => upstreamCalls(harness.calls, "uploads.mangadex.org").length;

  for (const [operation, target] of [
    ["search", SEARCH],
    ["detail", DETAIL],
    ["chapters", CHAPTERS],
  ]) {
    const before = apiCount();
    const first = await harness.gateway.handle(metaRequest(target, harness.token, operation));
    assert.equal(first.status, 200, operation);
    await first.arrayBuffer();
    const second = await harness.gateway.handle(metaRequest(target, harness.token, operation));
    assert.equal(second.status, 200, operation);
    assert.deepEqual(await second.json(), { ok: true }, operation);
    assert.equal(apiCount() - before, 1, `${operation} hits upstream once`);
  }

  const pagesBefore = apiCount();
  for (let index = 0; index < 2; index += 1) {
    const response = await harness.gateway.handle(metaRequest(PAGES, harness.token, "pages"));
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal(apiCount() - pagesBefore, 2, "at-home pages operation is never cached");

  const uploadsBefore = uploadsCount();
  for (let index = 0; index < 2; index += 1) {
    const response = await harness.gateway.handle(targetRequest(IMAGE, harness.token));
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal(uploadsCount() - uploadsBefore, 2, "image bytes are never cached");
});

test("metadata cache serves repeated GETs within TTL, expires, and returns independent bodies", async () => {
  let upstreamCount = 0;
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "45000" },
    handler: () => {
      upstreamCount += 1;
      return jsonResponse({ call: upstreamCount }, 200, {
        "cache-control": "public, max-age=15",
      });
    },
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));

  const first = await send();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).call, 1);
  const second = await send();
  assert.equal(second.status, 200);
  assert.equal((await second.json()).call, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);

  harness.clock.advance(44_999);
  const stillCached = await send();
  assert.equal(stillCached.status, 200);
  assert.equal((await stillCached.json()).call, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);

  harness.clock.advance(2);
  const expired = await send();
  assert.equal(expired.status, 200);
  assert.equal((await expired.json()).call, 2);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 2);
});

test("concurrent identical metadata GETs coalesce into one upstream fetch", async () => {
  let releaseGate;
  const gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  let started = 0;
  let notifyStarted;
  const startedFirst = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "45000" },
    handler: async () => {
      started += 1;
      if (started === 1) notifyStarted();
      await gate;
      return jsonResponse({ ok: true }, 200, { "cache-control": "public, max-age=15" });
    },
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));

  const first = send();
  await startedFirst;
  const second = send();
  await new Promise((resolve) => setTimeout(resolve, 20));
  releaseGate();
  const [firstResponse, secondResponse] = await Promise.all([first, second]);
  assert.equal(firstResponse.status, 200);
  assert.equal(secondResponse.status, 200);
  assert.deepEqual(await firstResponse.json(), { ok: true });
  assert.deepEqual(await secondResponse.json(), { ok: true });
  assert.equal(started, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

test("metadata cache is disabled when METADATA_CACHE_TTL_MS is zero", async () => {
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "0" },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 2);
});

test("metadata cache never stores private, no-store, non-200, error or non-JSON responses", async () => {
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "45000" },
    handler: (url) => {
      const limit = new URL(url).searchParams.get("limit");
      if (limit === "101") {
        return jsonResponse({ ok: 101 }, 200, { "cache-control": "private, max-age=60" });
      }
      if (limit === "102") {
        return jsonResponse({ ok: 102 }, 200, { "cache-control": "no-store" });
      }
      if (limit === "103") return jsonResponse({ error: "missing" }, 404);
      if (limit === "104") return jsonResponse({ error: "boom" }, 500);
      if (limit === "105") {
        return new Response("plain text", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      return jsonResponse({ ok: true });
    },
  });
  const url = (limit) => `https://api.mangadex.org/manga?limit=${limit}`;
  const send = (limit) => harness.gateway.handle(metaRequest(url(limit), harness.token, "search"));

  for (const [limit, expectedStatus] of [
    [101, 200],
    [102, 200],
    [103, 404],
    [104, 502],
    [105, 502],
  ]) {
    const first = await send(limit);
    assert.equal(first.status, expectedStatus, `limit ${limit}`);
    await first.arrayBuffer();
    const second = await send(limit);
    assert.equal(second.status, expectedStatus, `limit ${limit}`);
    assert.equal(upstreamForLimit(harness.calls, limit), 2, `limit ${limit} was not cached`);
  }
});

test("cached metadata is served only after auth, kill switch and plan checks pass", async () => {
  const values = {};
  const harness = await createHarness({
    kv: kvStub(values),
    env: {
      ...HIGH_LIMITS,
      HEALTH_TOKEN: "cache-health",
      METADATA_CACHE_TTL_MS: "60000",
    },
    handler: () => jsonResponse({ ok: true }, 200, { "cache-control": "public, max-age=15" }),
  });
  const send = (token) => harness.gateway.handle(metaRequest(SEARCH, token, "search"));
  const apiCount = () => upstreamCalls(harness.calls, "api.mangadex.org").length;

  const warm = await send(harness.token);
  assert.equal(warm.status, 200);
  assert.deepEqual(await warm.json(), { ok: true });
  assert.equal(apiCount(), 1);

  // Missing token: 401, never the cached metadata.
  const anonymous = await send(undefined);
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error, "unauthenticated");
  assert.equal(apiCount(), 1);

  // A revoked session: 403 session_revoked, never the cached metadata.
  harness.fakeOptions.sessionState = "revoked";
  const exp = Math.floor(harness.clock.now() / 1000) + 3600;
  const revokedToken = await mintToken(harness.keys, {
    sub: USER_ID,
    session_id: "sess-revoked-9999",
    exp,
  });
  const revoked = await send(revokedToken);
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json()).error, "session_revoked");
  assert.equal(apiCount(), 1);
  harness.fakeOptions.sessionState = "active";

  // An uninvited account: 403 not_invited, never the cached metadata.
  harness.fakeOptions.invited = false;
  const uninvited = await harness.gateway.handle(metaRequest(SEARCH, harness.otherToken, "search"));
  assert.equal(uninvited.status, 403);
  assert.equal((await uninvited.json()).error, "not_invited");
  harness.fakeOptions.invited = true;
  assert.equal(apiCount(), 1);

  // Invalid plan target is refused before the cache.
  const denied = await harness.gateway.handle(
    targetRequest("https://evil.example.com/steal", harness.token, {}, { operation: "search" }),
  );
  assert.equal(denied.status, 403);
  assert.equal(apiCount(), 1);

  // Kill switch applies before the cache even though the entry is still fresh.
  values["disabled-hosts"] = JSON.stringify(["api.mangadex.org"]);
  harness.clock.advance(31_000);
  const killed = await send(harness.token);
  assert.equal(killed.status, 404);
  assert.equal((await killed.json()).error, "not_available");
  assert.equal(apiCount(), 1);
});

test("cached metadata is keyed without the caller bearer token", async () => {
  const harness = await createHarness({
    env: { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "45000" },
    handler: () => jsonResponse({ ok: true }, 200, { "cache-control": "public, max-age=15" }),
  });
  const first = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal(first.status, 200);
  const exp = Math.floor(harness.clock.now() / 1000) + 3600;
  const secondToken = await mintToken(harness.keys, {
    sub: USER_ID,
    session_id: "sess-test-0002",
    exp,
  });
  const second = await harness.gateway.handle(metaRequest(SEARCH, secondToken, "search"));
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true });
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

// --- Provider-wide parking ---------------------------------------------------

test("provider parks cover all reviewed host patterns and expire with bounded jitter", () => {
  const now = 1_780_000_000_000;
  const config = quotaConfigFromEnv({ HOST_RPM: "120", USER_RPM: "60", HOST_BURST: "4" });
  assert.equal(domainMatchesHost("*.mangadex.network", "cdn.mangadex.network"), true);
  assert.equal(domainMatchesHost("*.mangadex.network", "mangadex.network"), false);
  assert.equal(domainMatchesHost("api.mangadex.org", "api.mangadex.org"), true);

  const state = createQuotaState(now);
  quotaParkProvider(state, config, {
    providerId: "mangadex",
    domains: ["api.mangadex.org", "uploads.mangadex.org", "*.mangadex.network"],
    host: "api.mangadex.org",
    endpoint: "api.mangadex.org/at-home",
    retryAfterMs: 5_000,
    now,
  });
  for (const [host, endpoint] of [
    ["api.mangadex.org", "api.mangadex.org/manga"],
    ["uploads.mangadex.org", "uploads.mangadex.org/data"],
    ["cdn.mangadex.network", "cdn.mangadex.network/data-saver"],
  ]) {
    const parked = quotaCheckPark(state, "mangadex", host, endpoint, now + 100);
    assert.equal(parked.ok, false);
    assert.equal(parked.kind, "endpoint_parked");
    assert.ok(parked.retryAfterMs > 0);
  }
  // Never shorter than the horizon, and jitter is bounded to 0-50 ms.
  assert.equal(
    quotaCheckPark(state, "mangadex", "api.mangadex.org", "api.mangadex.org/manga", now + 4_999).ok,
    false,
  );
  assert.equal(
    quotaCheckPark(state, "mangadex", "api.mangadex.org", "api.mangadex.org/manga", now + 5_051).ok,
    true,
  );
  assert.equal(state.counters.upstream429, 1);
  assert.equal(state.counters.parks, 1);
  assert.equal(state.counters.upstream429ByHost["api.mangadex.org"], 1);
  assert.equal(state.counters.refusals["upstream_mangadex"]?.["endpoint_parked"], 4);
});

// --- Attribution, logging, health -------------------------------------------

test("quota refusals log source/scope/host/endpoint without URLs or tokens", async () => {
  const harness = await createHarness({
    env: {
      USER_RPM: "1",
      USER_BURST: "1",
      HOST_RPM: "100",
      HOST_BURST: "100",
      HOST_CONCURRENCY: "100",
      METADATA_CACHE_TTL_MS: "0",
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal((await send()).status, 200);
  const refused = await send();
  assert.equal(refused.status, 429);
  const body = await refused.json();
  assert.equal(body.source, "gateway_quota");
  assert.equal(body.scope, "user_rate");
  assert.equal(body.host, "api.mangadex.org");
  assert.equal(body.endpoint, "api.mangadex.org/manga");
  assert.ok(body.retryAfterMs > 0);
  assert.ok(body.retryAfterSeconds >= 1);
  assert.ok(Number(refused.headers.get("retry-after")) >= 1);

  const refusedLog = harness.logs.find(
    (event) =>
      event.event === "quota_refused" &&
      event.source === "gateway_quota" &&
      event.scope === "user_rate",
  );
  assert.ok(refusedLog);
  assert.equal(refusedLog.host, "api.mangadex.org");
  assert.equal(refusedLog.endpoint, "api.mangadex.org/manga");
  assert.equal(refusedLog.operation, "search");
  assert.equal(refusedLog.provider, "mangadex");
  const serialized = JSON.stringify(harness.logs);
  assert.equal(serialized.includes("limit=1"), false);
  assert.equal(serialized.includes(harness.token), false);
  assert.equal(serialized.includes("https://"), false);
});

test("budget refusal carries source/scope/retryAfterSeconds, logs and is counted; health stays exempt", async () => {
  const env = {
    HEALTH_TOKEN: "budget-health",
    DAILY_BUDGET: "1",
    DAILY_BUDGET_RESERVE: "0",
    USER_RPM: "1000",
    USER_BURST: "100",
    HOST_RPM: "1000",
    HOST_BURST: "100",
    HOST_CONCURRENCY: "100",
    METADATA_CACHE_TTL_MS: "0",
  };
  const harness = await createHarness({ env, handler: () => jsonResponse({ ok: true }) });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal((await send()).status, 200);
  const stopped = await send();
  assert.equal(stopped.status, 503);
  const body = await stopped.json();
  assert.equal(body.error, "budget_reached");
  assert.equal(body.source, "gateway_quota");
  assert.equal(body.scope, "budget");
  assert.ok(body.retryAfterSeconds > 0);
  assert.ok(Number(stopped.headers.get("retry-after")) > 0);
  const budgetLog = harness.logs.find(
    (event) =>
      event.event === "budget_refused" &&
      event.source === "gateway_quota" &&
      event.scope === "budget",
  );
  assert.ok(budgetLog);

  const firstHealth = await harness.gateway.handle(healthRequest("budget-health"));
  assert.equal(firstHealth.status, 200);
  const firstBody = await firstHealth.json();
  assert.equal(firstBody.refusals.gateway_quota.budget, 1);
  assert.equal(firstBody.budgetRemaining, 0);
  const secondHealth = await harness.gateway.handle(healthRequest("budget-health"));
  assert.equal(secondHealth.status, 200);
  const secondBody = await secondHealth.json();
  assert.equal(secondBody.budgetRemaining, 0, "health is exempt from the fetch budget");
  assert.equal(secondBody.refusals.gateway_quota.budget, 1);
});

test("upstream 429 parks the provider, logs the park, and shows in /health across restarts", async () => {
  const env = {
    HEALTH_TOKEN: "park-health",
    ...HIGH_LIMITS,
    METADATA_CACHE_TTL_MS: "45000",
  };
  const quota = createQuotaNamespace(env);
  const harness = await createHarness({
    env,
    quotaNamespace: quota.namespace,
    handler: () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } }),
  });
  const first = await harness.gateway.handle(metaRequest(PAGES, harness.token, "pages"));
  assert.equal(first.status, 429);
  const firstBody = await first.json();
  assert.equal(firstBody.source, "upstream_mangadex");
  assert.equal(firstBody.scope, "endpoint_parked");
  assert.equal(firstBody.host, "api.mangadex.org");
  assert.equal(firstBody.endpoint, "api.mangadex.org/at-home");
  assert.equal(first.headers.get("retry-after"), "30");

  const parkedLog = harness.logs.find((event) => event.event === "upstream_parked");
  assert.ok(parkedLog);
  assert.equal(parkedLog.source, "upstream_mangadex");
  assert.equal(parkedLog.parkMs, 30_000);
  assert.equal(parkedLog.host, "api.mangadex.org");
  assert.equal(parkedLog.endpoint, "api.mangadex.org/at-home");
  assert.equal(parkedLog.operation, "pages");
  assert.equal(parkedLog.provider, "mangadex");

  // Sibling endpoint/host is refused without upstream traffic and logged.
  const sibling = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal(sibling.status, 429);
  const siblingBody = await sibling.json();
  assert.equal(siblingBody.source, "upstream_mangadex");
  assert.equal(siblingBody.scope, "endpoint_parked");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
  assert.ok(
    harness.logs.some(
      (event) =>
        event.event === "quota_refused" &&
        event.source === "upstream_mangadex" &&
        event.scope === "endpoint_parked" &&
        event.operation === "search",
    ),
  );

  const health = await harness.gateway.handle(healthRequest("park-health"));
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.limits.userRpm, 1000);
  assert.equal(body.limits.userBurst, 100);
  assert.equal(body.limits.hostRpm, 1000);
  assert.equal(body.limits.hostBurst, 100);
  assert.equal(body.limits.hostConcurrency, 100);
  assert.equal(body.limits.userDaily, 10000);
  assert.equal(body.limits.hostUserSharePercent, 50);
  assert.equal(body.limits.metadataCacheTtlMs, 45000);
  assert.equal(body.cache.ttlMs, 45000);
  assert.equal(body.cache.enabled, true);
  assert.equal(body.refusals.upstream_mangadex.endpoint_parked, 1);
  assert.equal(body.upstream.rateLimited429, 1);
  assert.equal(body.upstream.parks, 1);
  assert.equal(body.upstream.byHost["api.mangadex.org"], 1);
  assert.ok(Array.isArray(body.upstream.parkHorizons));
  assert.ok(body.upstream.parkHorizons.length > 0);
  const providerPark = body.upstream.parkHorizons.find(
    (horizon) => horizon.kind === "provider" && horizon.key === "mangadex",
  );
  assert.ok(providerPark);
  assert.ok(providerPark.retryAfterMs > 0 && providerPark.retryAfterMs <= 30_100);
  assert.ok(providerPark.domains.includes("*.mangadex.network"));

  const serialized = JSON.stringify(harness.logs);
  assert.equal(serialized.includes("chapter-1"), false);
  assert.equal(serialized.includes("https://"), false);

  // Counters and park horizons persist across a Durable Object restart.
  quota.restart();
  const restartedHealth = await harness.gateway.handle(healthRequest("park-health"));
  assert.equal(restartedHealth.status, 200);
  const restartedBody = await restartedHealth.json();
  assert.equal(restartedBody.upstream.rateLimited429, 1);
  assert.equal(restartedBody.upstream.parks, 1);
  assert.equal(restartedBody.refusals.upstream_mangadex.endpoint_parked, 1);
  assert.ok(restartedBody.upstream.parkHorizons.length > 0);
});

test("/health reports persisted refusal counts and limiter config while remaining token-gated", async () => {
  const env = {
    HEALTH_TOKEN: "summary-health",
    USER_RPM: "1",
    USER_BURST: "1",
    HOST_RPM: "120",
    HOST_BURST: "4",
    HOST_CONCURRENCY: "4",
    USER_DAILY_BUDGET: "50",
    DAILY_BUDGET: "5",
    DAILY_BUDGET_RESERVE: "0",
    METADATA_CACHE_TTL_MS: "45000",
  };
  const quota = createQuotaNamespace(env);
  const harness = await createHarness({
    env,
    quotaNamespace: quota.namespace,
    handler: () => jsonResponse({ ok: true }),
  });
  const send = () => harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  const warm = await send();
  assert.equal(warm.status, 200);
  await warm.arrayBuffer();
  const limited = await send();
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).scope, "user_rate");

  const anonymous = await harness.gateway.handle(healthRequest());
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).budgetRemaining, undefined);
  const wrong = await harness.gateway.handle(healthRequest("wrong-token"));
  assert.equal(wrong.status, 401);

  const health = await harness.gateway.handle(healthRequest("summary-health"));
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.status, "ok");
  assert.equal(body.limiterAvailable, true);
  assert.equal(body.limits.userRpm, 1);
  assert.equal(body.limits.userBurst, 1);
  assert.equal(body.limits.hostRpm, 120);
  assert.equal(body.limits.hostBurst, 4);
  assert.equal(body.limits.hostConcurrency, 4);
  assert.equal(body.limits.hostConcurrencyLeaseMs, 15000);
  assert.equal(body.limits.userDaily, 50);
  assert.equal(body.limits.dailyBudget, 5);
  assert.equal(body.limits.dailyReserve, 0);
  assert.equal(body.limits.metadataCacheTtlMs, 45000);
  assert.equal(body.cache.ttlMs, 45000);
  assert.equal(body.refusals.gateway_quota.user_rate, 1);
  assert.equal(body.upstream.rateLimited429, 0);
  assert.equal(body.upstream.parks, 0);
  assert.ok(Array.isArray(body.upstream.parkHorizons));
  // Two requests, plus the first one's host lease and its release.
  assert.equal(body.budgetRemaining, 1);
  assert.equal(body.effectiveBudget, 5);

  quota.restart();
  const restarted = await harness.gateway.handle(healthRequest("summary-health"));
  const restartedBody = await restarted.json();
  assert.equal(restartedBody.refusals.gateway_quota.user_rate, 1);
  assert.equal(restartedBody.budgetRemaining, 1);

  // Day-scoped refusal counters reset on the next UTC day.
  harness.clock.advance(24 * 60 * 60 * 1000);
  const nextDay = await harness.gateway.handle(healthRequest("summary-health"));
  const nextDayBody = await nextDay.json();
  assert.equal(nextDayBody.refusals.gateway_quota, undefined);
});

// --- Slice 2: cover edge cache, browser Cache-Control, DO RPC reduction, compression ---

test("cover cache stores cover images for 24 h, skips pages/oversized/svg/private, and reports stats in /health", async () => {
  const COVER = "https://uploads.mangadex.org/covers/manga-1/cover.jpg";
  const MANHWAUS_COVER = "https://img.manhwaus.net/wp-content/uploads/2026/01/cover.jpg";
  const MANHWAUS_PAGE = "https://img.manhwaus.net/wp-content/uploads/2026/01/page-1.jpg";
  const HUGE_COVER = "https://uploads.mangadex.org/covers/manga-1/huge.jpg";
  const SVG_COVER = "https://uploads.mangadex.org/covers/manga-1/bad.svg";
  const MISSING_COVER = "https://uploads.mangadex.org/covers/manga-1/missing.jpg";
  const PRIVATE_COVER = "https://uploads.mangadex.org/covers/manga-1/private.jpg";

  const harness = await createHarness({
    env: { ...HIGH_LIMITS, HEALTH_TOKEN: "cover-health" },
    handler: (url) => {
      if (url === HUGE_COVER) {
        return new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url === SVG_COVER) {
        return new Response("<svg/>", {
          status: 200,
          headers: {
            "content-type": "image/svg+xml",
            "cache-control": "public, max-age=31536000",
          },
        });
      }
      if (url === MISSING_COVER) {
        return new Response("not found", {
          status: 404,
          headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" },
        });
      }
      if (url === PRIVATE_COVER) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=60" },
        });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    },
  });

  // MangaDex /covers/... is cached (both explicit operation=cover and untyped, since it cannot match `page`).
  const firstCover = await harness.gateway.handle(
    targetRequest(COVER, harness.token, {}, { operation: "cover" }),
  );
  assert.equal(firstCover.status, 200);
  assert.equal(
    firstCover.headers.get("cache-control"),
    "private, max-age=86400, stale-while-revalidate=604800",
  );
  await firstCover.arrayBuffer();

  const secondCover = await harness.gateway.handle(
    targetRequest(COVER, harness.token, {}, { operation: "cover" }),
  );
  assert.equal(secondCover.status, 200);
  assert.equal(
    secondCover.headers.get("cache-control"),
    "private, max-age=86400, stale-while-revalidate=604800",
  );
  await secondCover.arrayBuffer();
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 1);

  // Still cached at 23h, refetched after 24h (mint fresh tokens for the advanced clock).
  const freshToken = () =>
    mintToken(harness.keys, {
      sub: USER_ID,
      exp: Math.floor(harness.clock.now() / 1000) + 3600,
    });
  harness.clock.advance(23 * 60 * 60 * 1000);
  const stillWarm = await harness.gateway.handle(
    targetRequest(COVER, await freshToken(), {}, { operation: "cover" }),
  );
  assert.equal(stillWarm.status, 200);
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 1);

  harness.clock.advance(60 * 60 * 1000 + 1);
  const activeToken = await freshToken();
  const expiredCover = await harness.gateway.handle(
    targetRequest(COVER, activeToken, {}, { operation: "cover" }),
  );
  assert.equal(expiredCover.status, 200);
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 2);

  // Wildcard-tail provider caches only when explicitly marked operation=cover.
  const manhwausCoverReq = () =>
    targetRequest(
      MANHWAUS_COVER,
      activeToken,
      {},
      { providerId: "manhwaus", version: "1.0.0", operation: "cover" },
    );
  assert.equal((await harness.gateway.handle(manhwausCoverReq())).status, 200);
  assert.equal((await harness.gateway.handle(manhwausCoverReq())).status, 200);
  assert.equal(upstreamCalls(harness.calls, "img.manhwaus.net").length, 1);

  // Untyped wildcard-tail image URL is NOT cached (could be a chapter page).
  const beforeUntyped = upstreamCalls(harness.calls, "img.manhwaus.net").length;
  const untypedReq = () =>
    targetRequest(MANHWAUS_PAGE, activeToken, {}, { providerId: "manhwaus", version: "1.0.0" });
  const untypedFirst = await harness.gateway.handle(untypedReq());
  const untypedSecond = await harness.gateway.handle(untypedReq());
  assert.equal(untypedFirst.status, 200);
  assert.equal(untypedSecond.status, 200);
  assert.equal(untypedFirst.headers.get("cache-control"), "no-store");
  assert.equal(upstreamCalls(harness.calls, "img.manhwaus.net").length, beforeUntyped + 2);

  // Explicit operation=page is never cached and emits Cache-Control: no-store.
  const beforePage = upstreamCalls(harness.calls, "img.manhwaus.net").length;
  const pageReq = () =>
    targetRequest(
      MANHWAUS_PAGE,
      activeToken,
      {},
      { providerId: "manhwaus", version: "1.0.0", operation: "page" },
    );
  const pageFirst = await harness.gateway.handle(pageReq());
  const pageSecond = await harness.gateway.handle(pageReq());
  assert.equal(pageFirst.status, 200);
  assert.equal(pageSecond.status, 200);
  assert.equal(pageFirst.headers.get("cache-control"), "no-store");
  assert.equal(upstreamCalls(harness.calls, "img.manhwaus.net").length, beforePage + 2);

  // Covers > 2 MiB, SVG, and private covers still pass through or refuse cleanly without caching.
  const beforeHuge = upstreamCalls(harness.calls, "uploads.mangadex.org").length;
  for (let i = 0; i < 2; i += 1) {
    const huge = await harness.gateway.handle(
      targetRequest(HUGE_COVER, activeToken, {}, { operation: "cover" }),
    );
    assert.equal(huge.status, 200);
    assert.equal(huge.headers.get("cache-control"), "no-store");
    assert.equal((await huge.arrayBuffer()).byteLength, 2 * 1024 * 1024 + 1);
  }
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, beforeHuge + 2);

  const beforePrivate = upstreamCalls(harness.calls, "uploads.mangadex.org").length;
  for (let i = 0; i < 2; i += 1) {
    const priv = await harness.gateway.handle(
      targetRequest(PRIVATE_COVER, activeToken, {}, { operation: "cover" }),
    );
    assert.equal(priv.status, 200);
    assert.equal(priv.headers.get("cache-control"), "no-store");
  }
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, beforePrivate + 2);

  const beforeSvg = upstreamCalls(harness.calls, "uploads.mangadex.org").length;
  for (let i = 0; i < 2; i += 1) {
    const svg = await harness.gateway.handle(
      targetRequest(SVG_COVER, activeToken, {}, { operation: "cover" }),
    );
    assert.equal(svg.status, 200);
    assert.equal(svg.headers.get("cache-control"), "no-store");
  }
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, beforeSvg + 2);

  const beforeMissing = upstreamCalls(harness.calls, "uploads.mangadex.org").length;
  for (let i = 0; i < 2; i += 1) {
    const missing = await harness.gateway.handle(
      targetRequest(MISSING_COVER, activeToken, {}, { operation: "cover" }),
    );
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
  }
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, beforeMissing + 2);

  const health = await harness.gateway.handle(healthRequest("cover-health"));
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.limits.coverCacheTtlMs, 86_400_000);
  assert.equal(healthBody.coverCache.enabled, true);
  assert.ok(healthBody.coverCache.hits >= 3);
  assert.ok(healthBody.coverCache.stores >= 3);
});

test("cache hits skip host/park DO RPCs and keep serving cached metadata during an upstream park", async () => {
  const actions = [];
  const env = { ...HIGH_LIMITS, METADATA_CACHE_TTL_MS: "60000" };
  const baseQuota = createQuotaNamespace(env);
  const trackingNamespace = {
    idFromName: (name) => baseQuota.namespace.idFromName(name),
    get: (id) => {
      const stub = baseQuota.namespace.get(id);
      return {
        fetch: async (request) => {
          const clone = request.clone();
          const payload = await clone.json();
          actions.push(payload.action);
          return stub.fetch(request);
        },
      };
    },
  };
  let upstreamMode = "ok";
  const harness = await createHarness({
    env,
    quotaNamespace: trackingNamespace,
    handler: () => {
      if (upstreamMode === "park") {
        return new Response("slow down", { status: 429, headers: { "retry-after": "30" } });
      }
      return jsonResponse({ ok: true });
    },
  });

  // Miss performs admit, host, release (no redundant park_check). The policy is read
  // once a minute per isolate.
  const first = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, max-age=60");
  assert.deepEqual(actions, ["policy_read", "admit", "host", "release"]);

  // Cache hit performs only the admission — zero host/park/release DO RPCs.
  actions.length = 0;
  const hit = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get("cache-control"), "private, max-age=60");
  assert.deepEqual(actions, ["admit"]);

  // Park the provider via an uncached pages call; cached SEARCH still serves with 0 upstream calls,
  // while an uncached DETAIL misses and refuses with 429 endpoint_parked.
  upstreamMode = "park";
  const parkedTrigger = await harness.gateway.handle(metaRequest(PAGES, harness.token, "pages"));
  assert.equal(parkedTrigger.status, 429);
  const callsBeforeCachedRead = upstreamCalls(harness.calls, "api.mangadex.org").length;
  const cachedDuringPark = await harness.gateway.handle(
    metaRequest(SEARCH, harness.token, "search"),
  );
  assert.equal(cachedDuringPark.status, 200);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, callsBeforeCachedRead);

  const missedDuringPark = await harness.gateway.handle(
    metaRequest(DETAIL, harness.token, "detail"),
  );
  assert.equal(missedDuringPark.status, 429);
  assert.equal((await missedDuringPark.json()).scope, "endpoint_parked");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, callsBeforeCachedRead);
});

test("registry route emits public cache headers and compressed upstream responses drop stale content-length", async () => {
  const harness = await createHarness({
    env: HIGH_LIMITS,
    handler: (url) => {
      const body = JSON.stringify({ decoded: "longer-than-compressed-wire-length" });
      if (url.includes("/at-home/")) {
        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/json",
            "content-encoding": "gzip",
            "content-length": "10",
          },
        });
      }
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-encoding": "br",
          "content-length": "10",
        },
      });
    },
  });

  const registry = await harness.gateway.handle(
    new Request("https://gateway.test/registry/mangadex/1"),
  );
  assert.equal(registry.status, 200);
  assert.equal(
    registry.headers.get("cache-control"),
    "public, max-age=300, stale-while-revalidate=3600",
  );

  // Pass-through (pages) with non-identity Content-Encoding drops stale Content-Length and sends no-store.
  const pages = await harness.gateway.handle(metaRequest(PAGES, harness.token, "pages"));
  assert.equal(pages.status, 200);
  assert.equal(pages.headers.get("content-length"), null);
  assert.equal(pages.headers.get("cache-control"), "no-store");
  assert.deepEqual(await pages.json(), { decoded: "longer-than-compressed-wire-length" });

  // Buffered (search) with non-identity Content-Encoding emits the decoded byte length.
  const search = await harness.gateway.handle(metaRequest(SEARCH, harness.token, "search"));
  assert.equal(search.status, 200);
  const text = await search.text();
  assert.equal(
    search.headers.get("content-length"),
    String(new TextEncoder().encode(text).byteLength),
  );
  assert.equal(search.headers.get("cache-control"), "private, max-age=300");
});

test("metadata cache enforces maxMemoryBytes by evicting oldest entries", async () => {
  let now = 1_000;
  const cache = createMetadataCache({
    ttlMs: 60_000,
    now: () => now,
    cacheApi: null,
    maxMemoryEntries: 10,
    maxMemoryBytes: 10,
  });
  let fetches = 0;
  const makeOutcome = (size) => async () => {
    fetches += 1;
    return {
      status: 200,
      headers: { "content-type": "image/jpeg" },
      body: new Uint8Array(size),
      cacheable: true,
    };
  };

  await cache.getOrFetch("https://gateway-cache.internal/cover/a", makeOutcome(6));
  await cache.getOrFetch("https://gateway-cache.internal/cover/b", makeOutcome(6));
  assert.equal(fetches, 2);

  // Entry `a` was evicted to keep total bytes <= 10; `b` stays cached.
  await cache.getOrFetch("https://gateway-cache.internal/cover/b", makeOutcome(6));
  assert.equal(fetches, 2);
  await cache.getOrFetch("https://gateway-cache.internal/cover/a", makeOutcome(6));
  assert.equal(fetches, 3);
  now += 61_000;
});

test("metadata cache coalesces simultaneous misses issued in the same tick", async () => {
  const cache = createMetadataCache({
    ttlMs: 60_000,
    now: () => Date.now(),
    cacheApi: () => ({
      match: async () => undefined,
      put: async () => undefined,
      delete: async () => false,
    }),
  });

  let fetches = 0;
  const producer = async () => {
    fetches += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      status: 200,
      headers: { "content-type": "application/json" },
      body: new Uint8Array([1, 2, 3]),
      cacheable: true,
    };
  };

  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      cache.getOrFetch("https://gateway-cache.internal/meta/same-tick", producer),
    ),
  );
  assert.equal(results.length, 8);
  assert.equal(fetches, 1);
  assert.equal(cache.stats().coalesced, 7);
});

test("cover edge cache runs auth, policy and kill-switch checks before serving from caches.default", async () => {
  const COVER = "https://uploads.mangadex.org/covers/manga-auth/cover.jpg";
  const entries = new Map();
  const sharedCache = {
    async match(request) {
      const entry = entries.get(request.url);
      return entry === undefined
        ? undefined
        : new Response(entry.bytes.slice(), { status: entry.status, headers: entry.headers });
    },
    async put(request, response) {
      entries.set(request.url, {
        status: response.status,
        headers: new Headers(response.headers),
        bytes: new Uint8Array(await response.arrayBuffer()),
      });
    },
    async delete(request) {
      return entries.delete(request.url);
    },
  };
  const values = {};
  const harness = await createHarness({
    kv: kvStub(values),
    cacheApi: sharedCache,
    env: { ...HIGH_LIMITS },
    handler: () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
  });
  const send = (token, url = COVER) =>
    harness.gateway.handle(targetRequest(url, token, {}, { operation: "cover" }));
  const uploadsCount = () => upstreamCalls(harness.calls, "uploads.mangadex.org").length;

  // Warm the shared edge cache as an authenticated, invited user.
  const warm = await send(harness.token);
  assert.equal(warm.status, 200);
  assert.equal(
    warm.headers.get("cache-control"),
    "private, max-age=86400, stale-while-revalidate=604800",
  );
  assert.equal(uploadsCount(), 1);
  assert.equal(entries.size, 1);
  const [[storedKey, storedEntry]] = [...entries.entries()];
  assert.equal(storedKey.includes(harness.token), false);
  assert.equal(storedEntry.headers.get("authorization"), null);
  assert.equal(storedEntry.headers.get("set-cookie"), null);

  // A second isolate with a different authenticated user hits caches.default with 0 upstream calls.
  const secondIsolate = await createHarness({
    kv: kvStub(values),
    cacheApi: sharedCache,
    clock: harness.clock,
    env: { ...HIGH_LIMITS },
    handler: () => {
      throw new Error("should have served from shared edge cache");
    },
  });
  const sharedHit = await secondIsolate.gateway.handle(
    targetRequest(COVER, secondIsolate.otherToken, {}, { operation: "cover" }),
  );
  assert.equal(sharedHit.status, 200);
  assert.equal(
    sharedHit.headers.get("cache-control"),
    "private, max-age=86400, stale-while-revalidate=604800",
  );
  assert.deepEqual(
    new Uint8Array(await sharedHit.arrayBuffer()),
    new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
  );

  // Unauthenticated request fails closed (401) even while cover is warm in edge cache.
  const unauth = await send(undefined);
  assert.equal(unauth.status, 401);
  assert.equal((await unauth.json()).error, "unauthenticated");

  // Revoked session fails closed (403) before cache lookup.
  harness.fakeOptions.sessionState = "revoked";
  const exp = Math.floor(harness.clock.now() / 1000) + 3600;
  const revokedToken = await mintToken(harness.keys, {
    sub: USER_ID,
    session_id: "sess-cover-revoked",
    exp,
  });
  const revoked = await send(revokedToken);
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json()).error, "session_revoked");
  harness.fakeOptions.sessionState = "active";

  // Wrong host fails closed (403) before cache lookup.
  const wrongHost = await send(
    harness.token,
    "https://evil.example.com/covers/manga-auth/cover.jpg",
  );
  assert.equal(wrongHost.status, 403);

  // Host kill switch fails closed (404) before cache lookup.
  values["disabled-hosts"] = JSON.stringify(["uploads.mangadex.org"]);
  harness.clock.advance(31_000);
  const killed = await send(harness.token);
  assert.equal(killed.status, 404);
  assert.equal(uploadsCount(), 1);
});

test("cover edge cache never stores responses with Set-Cookie, private or no-store headers", async () => {
  const entries = new Map();
  const sharedCache = {
    async match(request) {
      const entry = entries.get(request.url);
      return entry === undefined
        ? undefined
        : new Response(entry.bytes.slice(), { status: entry.status, headers: entry.headers });
    },
    async put(request, response) {
      entries.set(request.url, {
        status: response.status,
        headers: new Headers(response.headers),
        bytes: new Uint8Array(await response.arrayBuffer()),
      });
    },
    async delete(request) {
      return entries.delete(request.url);
    },
  };
  const COOKIE_COVER = "https://uploads.mangadex.org/covers/manga-1/cookie.jpg";
  const NO_STORE_COVER = "https://uploads.mangadex.org/covers/manga-1/nostore.jpg";
  const PRIVATE_COVER = "https://uploads.mangadex.org/covers/manga-1/priv.jpg";

  const harness = await createHarness({
    cacheApi: sharedCache,
    env: { ...HIGH_LIMITS },
    handler: (url) => {
      if (url === COOKIE_COVER) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "cache-control": "public, max-age=3600",
            "set-cookie": "session=secret; HttpOnly",
          },
        });
      }
      if (url === NO_STORE_COVER) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { "content-type": "image/jpeg", "cache-control": "no-store" },
        });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=300" },
      });
    },
  });

  for (const target of [COOKIE_COVER, NO_STORE_COVER, PRIVATE_COVER]) {
    const before = upstreamCalls(harness.calls, "uploads.mangadex.org").length;
    for (let i = 0; i < 2; i += 1) {
      const response = await harness.gateway.handle(
        targetRequest(target, harness.token, {}, { operation: "cover" }),
      );
      assert.equal(response.status, 200, target);
      assert.equal(response.headers.get("cache-control"), "no-store", target);
      assert.equal(response.headers.get("set-cookie"), null, target);
      await response.arrayBuffer();
    }
    assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, before + 2, target);
  }
  assert.equal(
    entries.size,
    0,
    "none of Set-Cookie, private, or no-store covers entered edge cache",
  );
});

test("coverCacheKey isolates entries by referer so differing or absent referers never share a cache hit", async () => {
  const base = {
    providerId: "mangagoku",
    version: "1.0.0",
    digest: "sha256:abc123",
    operation: "cover",
    url: "https://img-r1.2xstorage.com/thumb/1.webp",
  };
  const keyNoReferer = coverCacheKey(base);
  const keyEmptyReferer = coverCacheKey({ ...base, referer: "" });
  const keyRefererA = coverCacheKey({ ...base, referer: "https://shop-a.example/" });
  const keyRefererB = coverCacheKey({ ...base, referer: "https://shop-b.example/" });

  assert.equal(keyNoReferer, keyEmptyReferer);
  assert.notEqual(keyNoReferer, keyRefererA);
  assert.notEqual(keyNoReferer, keyRefererB);
  assert.notEqual(keyRefererA, keyRefererB);

  const cache = createMetadataCache({
    ttlMs: 60_000,
    now: () => 1_000,
    cacheApi: null,
  });
  let fetches = 0;
  const fetchWithTag = (tag) => async () => {
    fetches += 1;
    return {
      status: 200,
      headers: { "content-type": "image/webp" },
      body: new TextEncoder().encode(tag),
      cacheable: true,
    };
  };

  const r0 = await cache.getOrFetch(keyNoReferer, fetchWithTag("no-ref"));
  const rA = await cache.getOrFetch(keyRefererA, fetchWithTag("ref-a"));
  const rB = await cache.getOrFetch(keyRefererB, fetchWithTag("ref-b"));

  assert.equal(fetches, 3, "each referer policy misses independently");
  assert.equal(new TextDecoder().decode(r0.body), "no-ref");
  assert.equal(new TextDecoder().decode(rA.body), "ref-a");
  assert.equal(new TextDecoder().decode(rB.body), "ref-b");

  // Re-reading each key hits its own isolated entry without cross-policy bleed.
  const hitA = await cache.getOrFetch(keyRefererA, () => {
    throw new Error("should hit referer A entry");
  });
  assert.equal(new TextDecoder().decode(hitA.body), "ref-a");
  assert.equal(fetches, 3);
});
