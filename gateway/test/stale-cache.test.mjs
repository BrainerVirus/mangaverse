/**
 * Explicit stale serving (#766): the Cloudflare Cache API ignores both stale directives, so
 * the gateway keeps a bounded old copy and hands it out only when the source fails.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createHarness,
  createQuotaNamespace,
  healthRequest,
  kvStub,
  mintToken,
  targetRequest,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";

const SEARCH = "https://api.mangadex.org/manga?limit=1";
const COVER = "https://uploads.mangadex.org/covers/abc/one.jpg";
const ORIGIN = "https://app.example.test";
const TTL_MS = 60_000;
const DAY_MS = 86_400_000;
const LIMITS = {
  USER_RPM: "1000",
  USER_BURST: "100",
  USER_DAILY_BUDGET: "10000",
  HOST_RPM: "1000",
  HOST_BURST: "100",
  HOST_CONCURRENCY: "100",
  METADATA_CACHE_TTL_MS: String(TTL_MS),
  HEALTH_TOKEN: "stale-health",
};

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const limited = () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } });
const timedOut = () => {
  throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
};

/** The Cache API surface the gateway uses, shared between "isolates"; it never expires a copy. */
function sharedCacheApi() {
  const entries = new Map();
  return {
    entries,
    async match(request) {
      const entry = entries.get(request.url);
      return entry === undefined
        ? undefined
        : new Response(entry.bytes, { headers: entry.headers });
    },
    async put(request, response) {
      const { headers } = response;
      entries.set(request.url, { headers, bytes: await response.arrayBuffer() });
    },
    async delete(request) {
      return entries.delete(request.url);
    },
  };
}

async function setup(options = {}) {
  const source = { reply: () => json({ version: 1 }) };
  const harness = await createHarness({
    ...options,
    env: { ...LIMITS, ...options.env },
    cacheApi: options.cacheApi ?? null,
    handler: (...args) => source.reply(...args),
  });
  const get = (target = SEARCH, operation = "search", token = harness.token, headers = {}) =>
    harness.gateway.handle(targetRequest(target, token, { headers }, { operation }));
  const apiCalls = () => upstreamCalls(harness.calls, "api.mangadex.org").length;
  return { ...harness, source, get, apiCalls };
}

for (const [label, reply] of [
  ["429", limited],
  ["500", () => json({}, 500)],
  ["503", () => json({}, 503)],
  ["timeout", timedOut],
  [
    "transport failure",
    () => {
      throw new TypeError("network");
    },
  ],
]) {
  test(`an expired copy answers when the source fails with a ${label}`, async () => {
    const { source, get, clock, apiCalls, logs, token } = await setup();
    await get();
    clock.advance(TTL_MS + 1_000);
    source.reply = reply;
    const stale = await get();
    assert.equal(stale.status, 200);
    assert.deepEqual(await stale.json(), { version: 1 });
    assert.equal(stale.headers.get("cache-control"), "no-store");
    assert.equal(stale.headers.get("age"), "61");
    assert.equal(apiCalls(), 2, "the source is asked first");
    const event = logs.find((entry) => entry.event === "stale_served");
    assert.deepEqual(event, {
      event: "stale_served",
      provider: "mangadex",
      operation: "search",
      host: "api.mangadex.org",
      endpoint: "api.mangadex.org/manga",
      ageMs: 61_000,
    });
    assert.equal(JSON.stringify(logs).includes(token), false);
  });
}

test("a parked source serves the stale copy without another upstream request", async () => {
  const { source, get, clock, apiCalls, gateway } = await setup();
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = limited;
  await get();
  assert.equal(apiCalls(), 2);
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 200);
  assert.equal(apiCalls(), 2);
  const health = await (await gateway.handle(healthRequest("stale-health"))).json();
  assert.equal(health.cache.staleServed, 3);
  assert.equal(health.limits.metadataStaleMaxAgeMs, DAY_MS);
});

test("a recovered source replaces the stale copy", async () => {
  const { source, get, clock } = await setup();
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = () => json({}, 503);
  await get();
  source.reply = () => json({ version: 2 });
  const fresh = await get();
  assert.deepEqual(await fresh.json(), { version: 2 });
  assert.equal(fresh.headers.get("cache-control"), "private, max-age=60");
  assert.equal(fresh.headers.get("age"), null);
});

test("a copy is never served past 24 h, however often it was reused", async () => {
  const { source, get, clock, keys } = await setup();
  const exp = Math.floor(clock.now() / 1000) + 2 * 86_400;
  const token = await mintToken(keys, { sub: USER_ID, exp });
  const read = () => get(SEARCH, "search", token);
  await read();
  source.reply = () => json({}, 503);
  clock.advance(DAY_MS - 1_000);
  assert.equal((await read()).status, 200);
  clock.advance(1_000);
  assert.equal((await read()).status, 502);
});

test("a failure with no copy is returned as it is and never stored", async () => {
  const { source, get, apiCalls } = await setup();
  source.reply = () => json({}, 503);
  assert.equal((await get()).status, 502);
  assert.equal((await get()).status, 502);
  assert.equal(apiCalls(), 2);
  source.reply = limited;
  assert.equal((await get()).status, 429);
});

test("an answer from the source drops the old copy instead of being masked by it", async () => {
  for (const reply of [
    () => json({ error: "gone" }, 404),
    () => json({ version: 2 }, 200, { "cache-control": "private" }),
    () => json({ version: 2 }, 200, { "cache-control": "no-store" }),
  ]) {
    const cacheApi = sharedCacheApi();
    const { source, get, clock } = await setup({ cacheApi });
    await get();
    clock.advance(TTL_MS + 1_000);
    source.reply = reply;
    const answer = await get();
    assert.equal(answer.status, reply().status);
    assert.notDeepEqual(await answer.json(), { version: 1 });
    assert.equal(cacheApi.entries.size, 0);
    source.reply = () => json({}, 503);
    assert.equal((await get()).status, 502);
  }
});

test("responses the source says to revalidate are cached but never served stale", async () => {
  for (const control of ["no-cache", "max-age=5, must-revalidate", "proxy-revalidate"]) {
    const { source, get, clock, apiCalls } = await setup();
    source.reply = () => json({ version: 1 }, 200, { "cache-control": control });
    await get();
    await get();
    assert.equal(apiCalls(), 1);
    clock.advance(TTL_MS + 1_000);
    source.reply = () => json({}, 503);
    assert.equal((await get()).status, 502, control);
  }
});

test("a wrong content type or an over-cap body is not masked, and the copy survives it", async () => {
  const { source, get, clock } = await setup({ env: { GATEWAY_MAX_BYTES: "64" } });
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = () => new Response("hello", { headers: { "content-type": "text/plain" } });
  assert.equal((await (await get()).json()).error, "content_type_not_allowed");
  source.reply = () => json({ big: "x".repeat(200) });
  assert.equal((await (await get()).json()).error, "body_too_large");
  source.reply = () => json({}, 503);
  assert.equal((await get()).status, 200);
});

test("auth, the kill switch and a limiter outage win over a stale copy", async () => {
  const values = {};
  const env = { ...LIMITS };
  const quota = createQuotaNamespace(env).namespace;
  let hostDown = false;
  const quotaNamespace = {
    idFromName: (name) => quota.idFromName(name),
    get: (id) => ({
      async fetch(request) {
        const { action } = await request.clone().json();
        return hostDown && action === "host"
          ? new Response("down", { status: 500 })
          : quota.get(id).fetch(request);
      },
    }),
  };
  const { source, get, clock } = await setup({ kv: kvStub(values), quotaNamespace });
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = () => json({}, 503);
  assert.equal((await get(SEARCH, "search", null)).status, 401);
  hostDown = true;
  const outage = await get();
  assert.equal(outage.status, 503);
  assert.equal((await outage.json()).error, "limiter_unavailable");
  hostDown = false;
  assert.equal((await get()).status, 200, "the outage did not cost the copy");
  values["disabled-providers"] = JSON.stringify(["mangadex"]);
  clock.advance(31_000);
  assert.equal((await get()).status, 404);
});

test("a stale answer carries the caller's own CORS headers, not the first caller's", async () => {
  const { source, get, clock } = await setup({ env: { GATEWAY_ORIGIN: ORIGIN } });
  await get(SEARCH, "search", undefined, { origin: ORIGIN });
  clock.advance(TTL_MS + 1_000);
  source.reply = () => json({}, 503);
  const allowed = await get(SEARCH, "search", undefined, { origin: ORIGIN });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);
  const other = await get(SEARCH, "search", undefined, { origin: "https://evil.example" });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});

test("one failed refresh answers every request waiting on it", async () => {
  const { source, get, clock, apiCalls } = await setup();
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return json({}, 503);
  };
  const answers = await Promise.all([get(), get(), get()]);
  for (const answer of answers) assert.deepEqual(await answer.json(), { version: 1 });
  assert.equal(apiCalls(), 2);
});

test("the page may read a stale answer's age, rounded up", async () => {
  const { source, get, clock } = await setup();
  await get();
  clock.advance(TTL_MS + 1);
  source.reply = () => json({}, 503);
  const stale = await get();
  assert.equal(stale.headers.get("age"), "61");
  assert.match(stale.headers.get("access-control-expose-headers"), /\bage\b/);
});

test("a slow shared read does not bring back the copy a finished refresh replaced", async () => {
  const cacheApi = sharedCacheApi();
  const { source, get, clock, apiCalls } = await setup({ cacheApi });
  await get();
  clock.advance(TTL_MS + 1_000);
  const { match } = cacheApi;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let reading;
  const started = new Promise((resolve) => (reading = resolve));
  cacheApi.match = async (request) => {
    cacheApi.match = match;
    const old = await match(request);
    reading();
    await held;
    return old;
  };
  const slow = get();
  await started;
  source.reply = () => json({ version: 2 });
  assert.deepEqual(await (await get()).json(), { version: 2 });
  source.reply = () => json({}, 503);
  release();
  assert.deepEqual(await (await slow).json(), { version: 2 });
  assert.deepEqual(await (await get()).json(), { version: 2 });
  assert.equal(apiCalls(), 2);
});

test("a cold isolate serves the shared stale copy, and prefers a newer shared copy to its own", async () => {
  const cacheApi = sharedCacheApi();
  const first = await setup({ cacheApi });
  const second = await setup({ cacheApi, clock: first.clock });
  await first.get();
  const [stored] = cacheApi.entries.values();
  assert.equal(stored.headers.get("cache-control"), "public, max-age=86400");
  first.clock.advance(TTL_MS + 1_000);
  second.source.reply = () => json({}, 503);
  assert.deepEqual(await (await second.get()).json(), { version: 1 });

  first.source.reply = () => json({ version: 2 });
  await first.get();
  const calls = second.apiCalls();
  assert.deepEqual(await (await second.get()).json(), { version: 2 });
  assert.equal(second.apiCalls(), calls);
});

test("a copy stored before stale serving existed is used only while fresh", async () => {
  const cacheApi = sharedCacheApi();
  const { get, clock } = await setup({ cacheApi });
  await get();
  for (const entry of cacheApi.entries.values()) {
    entry.headers.delete("x-gateway-cache-stale-until");
  }
  const cold = await setup({ cacheApi, clock });
  cold.source.reply = () => json({}, 503);
  assert.equal((await cold.get()).status, 200);
  assert.equal(cold.apiCalls(), 0);
  clock.advance(TTL_MS + 1_000);
  assert.equal((await cold.get()).status, 502);
});

test("a hung source is given up on within 5 s once a copy stands by", async (t) => {
  const timeouts = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => {
    timeouts.push(ms);
    return original(ms);
  });
  const { get, clock, source } = await setup({ env: { GATEWAY_TIMEOUT_MS: "9000" } });
  const seen = [];
  source.reply = () => {
    seen.push(timeouts.at(-1));
    return json({ version: 1 });
  };
  await get();
  clock.advance(TTL_MS + 1_000);
  await get();
  assert.deepEqual(seen, [9_000, 5_000]);
});

test("METADATA_STALE_MAX_AGE_MS=0 turns stale serving off", async () => {
  const { source, get, clock } = await setup({ env: { METADATA_STALE_MAX_AGE_MS: "0" } });
  await get();
  clock.advance(TTL_MS + 1_000);
  source.reply = () => json({}, 503);
  assert.equal((await get()).status, 502);
});

test("covers have no stale window, and MangaDex's placeholder picture is never stored", async () => {
  const { source, get, clock } = await setup({ env: { COVER_CACHE_TTL_MS: String(TTL_MS) } });
  const image = (headers) => () =>
    new Response(new Uint8Array([1, 2, 3]), {
      headers: { "content-type": "image/jpeg", ...headers },
    });
  source.reply = image({ "cache-control": "private, no-store" });
  assert.equal((await get(COVER, "cover")).status, 200);
  source.reply = () => json({}, 503);
  assert.equal((await get(COVER, "cover")).status, 502, "the placeholder was not stored");
  source.reply = image({ "cache-control": "public, max-age=315360000" });
  assert.equal((await get(COVER, "cover")).status, 200);
  clock.advance(TTL_MS + 1_000);
  source.reply = () => json({}, 503);
  assert.equal((await get(COVER, "cover")).status, 502);
});
