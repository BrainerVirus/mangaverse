/**
 * S14 cross-isolate quota correctness.
 *
 * Every counter is decided by one Durable Object. These tests point two gateway
 * instances at the same object and race them, so a regression back to isolate
 * state shows up as an extra 200 rather than as a documentation difference.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  createClock,
  createHarness,
  createQuotaNamespace,
  healthRequest,
  kvStub,
  targetRequest,
  upstreamCalls,
} from "./harness.mjs";

const MANGADEX = "https://api.mangadex.org/manga?limit=1";

function jsonResponse() {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function pair(options) {
  const clock = options.clock ?? createClock();
  // Quota tests exercise limiter arithmetic, not burst smoothing or metadata cache.
  const env = {
    USER_BURST: "1000",
    HOST_BURST: "1000",
    HOST_CONCURRENCY: "1000",
    METADATA_CACHE_TTL_MS: "0",
    ...(options.env ?? {}),
  };
  const quota = options.quota ?? createQuotaNamespace(env);
  const make = (overrides = {}) =>
    createHarness({
      clock,
      env,
      quotaNamespace: quota.namespace,
      handler: options.handler ?? jsonResponse,
      ...(options.kv !== undefined ? { kv: options.kv } : {}),
      ...overrides,
    });
  const first = await make(options.first);
  const second = await make(options.second);
  return { clock, quota, first, second };
}

test("two isolates share one account's daily budget exactly (concurrent)", async () => {
  const { first, second } = await pair({
    env: { USER_RPM: "1000", HOST_RPM: "1000", USER_DAILY_BUDGET: "5" },
  });
  const requests = [];
  for (let index = 0; index < 10; index += 1) {
    const harness = index % 2 === 0 ? first : second;
    requests.push(harness.gateway.handle(targetRequest(MANGADEX, harness.token)));
  }
  const responses = await Promise.all(requests);
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 5);
  assert.equal(statuses.filter((status) => status === 429).length, 5);
  const upstream =
    upstreamCalls(first.calls, "api.mangadex.org").length +
    upstreamCalls(second.calls, "api.mangadex.org").length;
  assert.equal(upstream, 5);

  const capped = responses.find((response) => response.status === 429);
  assert.ok(capped);
  assert.equal((await capped.json()).scope, "user_daily");
  assert.ok(Number(capped.headers.get("retry-after")) > 0);
});

test("past its share an account uses what the day has to spare, and the others keep theirs", async () => {
  const { first } = await pair({
    env: {
      USER_RPM: "1000",
      HOST_RPM: "1000",
      USER_DAILY_BUDGET: "3",
      DAILY_KEPT_FOR_OTHERS: "4",
      DAILY_BUDGET: "12",
      DAILY_BUDGET_RESERVE: "0",
    },
  });
  const ask = async (token) => {
    const response = await first.gateway.handle(targetRequest(MANGADEX, token));
    return response.status === 200 ? 200 : (await response.json()).scope;
  };
  const reader = [];
  for (let index = 0; index < 9; index += 1) reader.push(await ask(first.token));
  // Eight of twelve, not three: the last four wait for the others.
  assert.deepEqual(reader, [...Array(8).fill(200), "user_daily"]);
  // The refused call was counted too, so three are left, and that is the other account's share.
  assert.deepEqual(
    [await ask(first.otherToken), await ask(first.otherToken), await ask(first.otherToken)],
    [200, 200, 200],
  );
});

test("the daily budget is shared across isolates and keeps the configured reserve", async () => {
  const { first, second } = await pair({
    env: {
      USER_RPM: "1000",
      HOST_RPM: "1000",
      DAILY_BUDGET: "10",
      DAILY_BUDGET_RESERVE: "2",
      HEALTH_TOKEN: "health",
    },
  });
  const requests = [];
  for (let index = 0; index < 12; index += 1) {
    const harness = index % 2 === 0 ? first : second;
    requests.push(harness.gateway.handle(targetRequest(MANGADEX, harness.token)));
  }
  const responses = await Promise.all(requests);
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 8);
  assert.equal(statuses.filter((status) => status === 503).length, 4);
  const upstream =
    upstreamCalls(first.calls, "api.mangadex.org").length +
    upstreamCalls(second.calls, "api.mangadex.org").length;
  assert.equal(upstream, 8);

  const health = await first.gateway.handle(healthRequest("health"));
  assert.equal(health.status, 200);
  assert.equal((await health.json()).limiterAvailable, true);
});

test("a per-account minute bucket is shared across isolates", async () => {
  const { first, second } = await pair({
    env: { USER_RPM: "2", HOST_RPM: "100", USER_DAILY_BUDGET: "100" },
  });
  const responses = await Promise.all([
    first.gateway.handle(targetRequest(MANGADEX, first.token)),
    second.gateway.handle(targetRequest(MANGADEX, second.token)),
    first.gateway.handle(targetRequest(MANGADEX, first.token)),
    second.gateway.handle(targetRequest(MANGADEX, second.token)),
  ]);
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 2);
  assert.equal(statuses.filter((status) => status === 429).length, 2);
});

test("a per-site minute bucket is shared across isolates", async () => {
  const { first, second } = await pair({
    env: { USER_RPM: "100", HOST_RPM: "2", USER_DAILY_BUDGET: "100" },
  });
  const responses = await Promise.all([
    first.gateway.handle(targetRequest(MANGADEX, first.token)),
    second.gateway.handle(targetRequest(MANGADEX, second.token)),
    first.gateway.handle(targetRequest(MANGADEX, first.otherToken)),
    second.gateway.handle(targetRequest(MANGADEX, second.otherToken)),
  ]);
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 2);
  assert.equal(statuses.filter((status) => status === 429).length, 2);
});

test("a last daily slot has exactly one winner under a concurrent race", async () => {
  const { first, second } = await pair({
    env: { USER_RPM: "1000", HOST_RPM: "1000", USER_DAILY_BUDGET: "1" },
  });
  const requests = [];
  for (let index = 0; index < 20; index += 1) {
    const harness = index % 2 === 0 ? first : second;
    requests.push(harness.gateway.handle(targetRequest(MANGADEX, harness.token)));
  }
  const statuses = (await Promise.all(requests)).map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 1);
  assert.equal(statuses.filter((status) => status === 429).length, 19);
});

test("an endpoint park is cross-isolate and honours Retry-After", async () => {
  const clock = createClock();
  let calls = 0;
  const { first, second } = await pair({
    clock,
    env: { USER_RPM: "1000", HOST_RPM: "1000" },
    handler: () => {
      calls += 1;
      if (calls === 1) {
        return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
      }
      return jsonResponse();
    },
  });
  const firstResponse = await first.gateway.handle(targetRequest(MANGADEX, first.token));
  assert.equal(firstResponse.status, 429);
  assert.equal(firstResponse.headers.get("retry-after"), "2");
  const secondResponse = await second.gateway.handle(targetRequest(MANGADEX, second.token));
  assert.equal(secondResponse.status, 429);
  assert.equal(calls, 1, "the parked endpoint was not called by the other isolate");
  clock.advance(2_100);
  const thirdResponse = await second.gateway.handle(targetRequest(MANGADEX, second.token));
  assert.equal(thirdResponse.status, 200);
  assert.equal(calls, 2);
});

test("a restarted Durable Object reloads counters from storage", async () => {
  const { quota, first } = await pair({
    env: { USER_RPM: "1000", HOST_RPM: "1000", USER_DAILY_BUDGET: "2" },
  });
  assert.equal((await first.gateway.handle(targetRequest(MANGADEX, first.token))).status, 200);
  assert.equal((await first.gateway.handle(targetRequest(MANGADEX, first.token))).status, 200);
  quota.restart();
  const refused = await first.gateway.handle(targetRequest(MANGADEX, first.token));
  assert.equal(refused.status, 429);
  assert.equal((await refused.json()).scope, "user_daily");
});

test("a missing quota binding fails closed with zero upstream traffic", async () => {
  const harness = await createHarness({
    quota: null,
    kv: kvStub({}),
    handler: jsonResponse,
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "limiter_unavailable");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("a failing quota object fails closed, never with local counters", async () => {
  const failingNamespace = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async () => {
        throw new Error("durable object unavailable");
      },
    }),
  };
  const harness = await createHarness({
    quotaNamespace: failingNamespace,
    kv: kvStub({}),
    handler: jsonResponse,
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "limiter_unavailable");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});
