import assert from "node:assert/strict";
import test from "node:test";

import {
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT,
} from "../src/web-traffic-headers.ts";
import {
  createClock,
  createHarness,
  createQuotaNamespace,
  healthRequest,
  kvStub,
  targetRequest,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";

const MANGADEX = "https://api.mangadex.org/manga?limit=1";
const UPLOADS = "https://uploads.mangadex.org/data/abc/1.jpg";
const COMICK = "https://api.comick.dev/v1.0/search?q=solo";

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function textOf(response) {
  return response.text();
}

test("GET /health fails closed without a configured token", async () => {
  const { gateway } = await createHarness({});
  const response = await gateway.handle(healthRequest("anything"));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});

test("GET /health requires the configured token and reports configuration", async () => {
  const { gateway } = await createHarness({ env: { HEALTH_TOKEN: "test-health-token" } });
  const missing = await gateway.handle(healthRequest());
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), { error: "unauthorized" });

  const wrong = await gateway.handle(healthRequest("wrong-token"));
  assert.equal(wrong.status, 401);

  const response = await gateway.handle(healthRequest("test-health-token"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.equal(body.authConfigured, true);
  assert.equal(body.allowlistedHosts, 16);
  assert.ok(body.budgetRemaining > 0);
});

test("OPTIONS answers a preflight without auth", async () => {
  const { gateway } = await createHarness({});
  const response = await gateway.handle(
    new Request("https://gateway.test/fetch", { method: "OPTIONS" }),
  );
  assert.equal(response.status, 204);
  assert.match(response.headers.get("access-control-allow-headers") ?? "", /authorization/);
});

test("an unknown path is 404 and a /fetch that is neither GET nor POST is 405", async () => {
  const { gateway } = await createHarness({});
  assert.equal((await gateway.handle(new Request("https://gateway.test/nope"))).status, 404);
  const put = await gateway.handle(
    new Request("https://gateway.test/fetch?url=https://api.mangadex.org/", { method: "PUT" }),
  );
  assert.equal(put.status, 405);
});

test("no bearer token is refused with 401 and no outbound request", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(targetRequest(MANGADEX, undefined));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "unauthenticated");
  assert.equal(harness.calls.length, 0);
});

test("a malformed token is refused with 401", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(targetRequest(MANGADEX, "not-a-jwt"));
  assert.equal(response.status, 401);
  assert.equal(harness.calls.length, 0);
});

test("an expired token is refused with 401", async () => {
  const harness = await createHarness({});
  const { keys, clock } = harness;
  const { mintToken } = await import("./harness.mjs");
  const expired = await mintToken(keys, { exp: Math.floor(clock.now() / 1000) - 1 });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, expired));
  assert.equal(response.status, 401);
});

test("a token with the wrong issuer or audience is refused", async () => {
  const harness = await createHarness({});
  const { keys, clock } = harness;
  const { mintToken } = await import("./harness.mjs");
  const exp = Math.floor(clock.now() / 1000) + 600;
  const wrongIssuer = await mintToken(keys, { exp, iss: "https://evil.test/auth/v1" });
  const wrongAudience = await mintToken(keys, { exp, aud: "anon" });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, wrongIssuer))).status, 401);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, wrongAudience))).status, 401);
});

test("a forged signature is refused", async () => {
  const harness = await createHarness({});
  const { keys, clock } = harness;
  const { mintToken } = await import("./harness.mjs");
  const good = await mintToken(keys, { exp: Math.floor(clock.now() / 1000) + 600 });
  const [header, payload] = good.split(".");
  const forged = `${header}.${payload}.${"A".repeat(86)}`;
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, forged))).status, 401);
});

test("a verified token whose account never redeemed an invite is 403 not_invited", async () => {
  const harness = await createHarness({ invited: false });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "not_invited");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("a token PostgREST rejects is 401", async () => {
  const harness = await createHarness({ invited: "unauthorized" });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 401);
});

test("an allowlisted host streams the upstream response with standard web-browser headers", async () => {
  const harness = await createHarness({
    handler: () => jsonResponse({ result: "ok" }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(await response.json(), { result: "ok" });

  const [upstream] = upstreamCalls(harness.calls, "api.mangadex.org");
  assert.ok(upstream);
  assert.equal(upstream.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.doesNotMatch(upstream.headers.get("user-agent") ?? "", /MangaVerse/i);
  assert.equal(upstream.headers.get("accept"), WEB_TRAFFIC_ACCEPT.json);
  assert.equal(upstream.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);
  assert.equal(upstream.headers.get("via"), null);
  assert.equal(upstream.headers.get("authorization"), null);
  assert.equal(upstream.headers.get("cookie"), null);
});

test("a request to an off-allowlist host is 403 with zero outbound requests", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(
    targetRequest("https://evil.example.com/steal", harness.token),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "plan_denied");
  assert.equal(upstreamCalls(harness.calls, "evil.example.com").length, 0);
});

test("a private-address literal is 403 before any outbound request", async () => {
  const harness = await createHarness({});
  for (const target of [
    "https://127.0.0.1/",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/",
    "https://localhost/",
  ]) {
    const response = await harness.gateway.handle(targetRequest(target, harness.token));
    assert.equal(response.status, 403, target);
    assert.equal((await response.json()).error, "blocked_address", target);
  }
  assert.equal(harness.calls.filter((call) => !call.url.includes("project.test")).length, 0);
});

test("a non-https or credential URL is 400", async () => {
  const harness = await createHarness({});
  assert.equal(
    (await harness.gateway.handle(targetRequest("http://api.mangadex.org/", harness.token))).status,
    400,
  );
  assert.equal(
    (
      await harness.gateway.handle(
        targetRequest("https://user:pass@api.mangadex.org/", harness.token),
      )
    ).status,
    400,
  );
  assert.equal(
    (await harness.gateway.handle(targetRequest("nonsense", harness.token))).status,
    400,
  );
});

test("a redirect off the allowlist is refused and never contacted", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example.com/target" },
      }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "redirect_not_allowed");
  assert.equal(upstreamCalls(harness.calls, "evil.example.com").length, 0);
});

test("a redirect to another allowlisted host is followed", async () => {
  const harness = await createHarness({
    handler: (url) => {
      if (url.startsWith("https://api.mangadex.org/")) {
        return new Response(null, { status: 302, headers: { location: UPLOADS } });
      }
      return new Response("image-bytes", {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    },
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 200);
  assert.equal(await textOf(response), "image-bytes");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 1);
});

test("a redirect that downgrades to http is refused", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://uploads.mangadex.org/plain" },
      }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "redirect_not_allowed");
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 0);
});

test("a redirect loop stops at the limit with 502", async () => {
  const harness = await createHarness({
    env: { HOST_RPM: "1000", HOST_BURST: "10" },
    handler: () => new Response(null, { status: 302, headers: { location: MANGADEX } }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "too_many_redirects");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 6);
});

test("an upstream 500 becomes 502 without leaking its body", async () => {
  const harness = await createHarness({
    handler: () => new Response("secret upstream detail", { status: 500 }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 502);
  const body = await response.text();
  assert.equal(body.includes("secret upstream detail"), false);
});

test("a timeout becomes 502 upstream_timeout", async () => {
  const harness = await createHarness({
    handler: () => {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    },
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "upstream_timeout");
});

test("a declared content-length over the cap is refused with 502", async () => {
  const harness = await createHarness({
    env: { GATEWAY_MAX_BYTES: "1024" },
    handler: () => new Response("", { status: 200, headers: { "content-length": "2048" } }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "body_too_large");
});

test("a stream that crosses the cap is aborted mid-stream", async () => {
  const AT_HOME = "https://api.mangadex.org/at-home/server/chapter-1";
  const harness = await createHarness({
    env: { GATEWAY_MAX_BYTES: "1024" },
    handler: () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(800));
            controller.enqueue(new Uint8Array(800));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  const response = await harness.gateway.handle(
    targetRequest(AT_HOME, harness.token, {}, { operation: "pages" }),
  );
  assert.equal(response.status, 200);
  await assert.rejects(() => response.arrayBuffer());
});

test("a declared content-length within the cap is passed through natively", async () => {
  const AT_HOME = "https://api.mangadex.org/at-home/server/chapter-1";
  const bytes = new TextEncoder().encode("declared-body");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const harness = await createHarness({
    handler: () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "application/json", "content-length": String(bytes.byteLength) },
      }),
  });
  const response = await harness.gateway.handle(
    targetRequest(AT_HOME, harness.token, {}, { operation: "pages" }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), String(bytes.byteLength));
  assert.equal(await textOf(response), "declared-body");
});

test("a chunked body with no declared length keeps the counted stream", async () => {
  const AT_HOME = "https://api.mangadex.org/at-home/server/chapter-1";
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("chunked-body"));
      controller.close();
    },
  });
  const harness = await createHarness({
    handler: () =>
      new Response(stream, { status: 200, headers: { "content-type": "application/json" } }),
  });
  const response = await harness.gateway.handle(
    targetRequest(AT_HOME, harness.token, {}, { operation: "pages" }),
  );
  assert.equal(response.status, 200);
  // No declared length: the body is piped through the counting transform, not the raw stream.
  assert.notEqual(response.body, stream);
  assert.equal(await textOf(response), "chunked-body");
});

test("an upstream 429 with Retry-After parks the endpoint", async () => {
  let count = 0;
  const harness = await createHarness({
    handler: () => {
      count += 1;
      return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
    },
  });
  const first = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(first.status, 429);
  assert.equal(first.headers.get("retry-after"), "2");

  const second = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(second.status, 429);
  // The parked host is not called again.
  assert.equal(count, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);

  harness.clock.advance(2_100);
  const third = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(third.status, 429); // still the upstream 429, now a fresh call
  assert.equal(count, 2);
});

test("an at-home 429 honours x-ratelimit-retry-after and parks the whole provider", async () => {
  const AT_HOME = "https://api.mangadex.org/at-home/server/chapter-1";
  const UPLOADS = "https://uploads.mangadex.org/data/abc/1.jpg";
  const CDN = "https://cdn.mangadex.network/data/abc/1.jpg";
  const clock = createClock();
  let atHomeCalls = 0;
  const harness = await createHarness({
    clock,
    env: { USER_RPM: "1000", USER_BURST: "100", HOST_RPM: "1000", HOST_BURST: "100" },
    handler: (url) => {
      if (url.startsWith("https://api.mangadex.org/at-home/")) {
        atHomeCalls += 1;
        if (atHomeCalls === 1) {
          const retryAt = Math.floor((clock.now() + 5_000) / 1000);
          return new Response("slow down", {
            status: 429,
            headers: { "x-ratelimit-retry-after": String(retryAt), "x-ratelimit-limit": "40" },
          });
        }
        return jsonResponse({ ok: true });
      }
      if (url.startsWith("https://uploads.mangadex.org/") || url.includes(".mangadex.network/")) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return jsonResponse({ ok: true });
    },
  });

  const first = await harness.gateway.handle(
    targetRequest(AT_HOME, harness.token, {}, { operation: "pages" }),
  );
  assert.equal(first.status, 429);
  // Epoch seconds is converted against the gateway clock: ~5 s, not the 60 s default.
  assert.equal(first.headers.get("retry-after"), "5");
  const firstBody = await first.json();
  assert.equal(firstBody.endpoint, "api.mangadex.org/at-home");
  assert.equal(firstBody.source, "upstream_mangadex");
  assert.equal(firstBody.scope, "endpoint_parked");
  assert.equal(
    harness.logs.some((event) => event.event === "upstream_parked" && event.parkMs === 5_000),
    true,
  );

  // MangaDex applies 429 across its reviewed hostnames: sibling endpoints and
  // hosts are refused without any upstream traffic during the park.
  const sibling = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, {}, { operation: "search" }),
  );
  assert.equal(sibling.status, 429);
  const siblingBody = await sibling.json();
  assert.equal(siblingBody.source, "upstream_mangadex");
  assert.equal(siblingBody.scope, "endpoint_parked");
  const uploads = await harness.gateway.handle(targetRequest(UPLOADS, harness.token));
  assert.equal(uploads.status, 429);
  const cdn = await harness.gateway.handle(targetRequest(CDN, harness.token));
  assert.equal(cdn.status, 429);
  assert.equal(atHomeCalls, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 0);
  assert.equal(upstreamCalls(harness.calls, "cdn.mangadex.network").length, 0);

  // Once the header's horizon (plus bounded resume jitter) passes, requests recover.
  clock.advance(5_100);
  const again = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, {}, { operation: "search" }),
  );
  assert.equal(again.status, 200);
  assert.equal(atHomeCalls, 1);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 2);
});

test("a 429 with no retry headers parks the endpoint for the 60 s default", async () => {
  let calls = 0;
  const harness = await createHarness({
    handler: () => {
      calls += 1;
      return new Response("", { status: 429 });
    },
  });
  const first = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(first.status, 429);
  assert.equal(first.headers.get("retry-after"), "60");
  const second = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(second.status, 429);
  assert.equal(calls, 1);
});

test("a per-user bucket stops one user without affecting another", async () => {
  const harness = await createHarness({ env: { USER_RPM: "2", HOST_RPM: "100" } });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  const blocked = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1);

  const other = await harness.gateway.handle(targetRequest(MANGADEX, harness.otherToken));
  assert.equal(other.status, 200);
});

test("a per-host bucket stops one host without affecting another", async () => {
  const harness = await createHarness({
    env: { USER_RPM: "20", HOST_RPM: "1", METADATA_CACHE_TTL_MS: "0" },
    handler: (url) =>
      url.startsWith("https://uploads.mangadex.org/")
        ? new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          })
        : jsonResponse({ ok: true }),
  });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 429);
  assert.equal((await harness.gateway.handle(targetRequest(UPLOADS, harness.token))).status, 200);
});

test("the daily budget stops fetching with 503 and a clear message", async () => {
  const harness = await createHarness({ env: { DAILY_BUDGET: "1" } });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  const stopped = await harness.gateway.handle(targetRequest(UPLOADS, harness.token));
  assert.equal(stopped.status, 503);
  const body = await stopped.json();
  assert.equal(body.error, "budget_reached");
  assert.match(String(body.message), /daily request budget/);
  assert.ok(Number(stopped.headers.get("retry-after")) > 0);
});

test("a user's daily share stops that user while another user still succeeds", async () => {
  const harness = await createHarness({ env: { USER_RPM: "100", USER_DAILY_BUDGET: "2" } });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  const capped = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(capped.status, 429);
  const body = await capped.json();
  assert.equal(body.scope, "user_daily");
  assert.match(String(body.message), /daily budget/);
  assert.ok(Number(capped.headers.get("retry-after")) > 0);

  // The other user has their own share and is unaffected.
  const other = await harness.gateway.handle(targetRequest(MANGADEX, harness.otherToken));
  assert.equal(other.status, 200);
});

test("a user's daily share resets at UTC midnight like the global budget", async () => {
  // One minute before UTC midnight; the token (one hour) outlives the reset.
  const clock = createClock(Date.UTC(2026, 0, 1, 23, 59, 0));
  const harness = await createHarness({
    clock,
    env: { USER_RPM: "100", USER_DAILY_BUDGET: "1" },
  });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 429);

  clock.advance(2 * 60_000);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
});

test("the KV kill switch disables a host immediately with 404", async () => {
  const harness = await createHarness({
    kv: kvStub({ "disabled-hosts": JSON.stringify(["api.mangadex.org"]) }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "not_available");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("the KV kill switch disables one user immediately with 404", async () => {
  const harness = await createHarness({
    kv: kvStub({ "disabled-users": JSON.stringify([USER_ID]) }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "not_available");

  const other = await harness.gateway.handle(targetRequest(MANGADEX, harness.otherToken));
  assert.equal(other.status, 200);
});

test("a wildcard kill-switch pattern disables subdomains only", async () => {
  const harness = await createHarness({
    kv: kvStub({ "disabled-hosts": JSON.stringify(["*.mangadex.network"]) }),
    handler: () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
  });
  const allowed = await harness.gateway.handle(
    targetRequest("https://uploads.mangadex.org/data/abc/1.jpg", harness.token),
  );
  assert.equal(allowed.status, 200);
  const disabled = await harness.gateway.handle(
    targetRequest("https://cdn.mangadex.network/data/abc/1.jpg", harness.token),
  );
  assert.equal(disabled.status, 404);
});

test("a KV read failure keeps the previous takedown", async () => {
  let fail = false;
  const kv = {
    async get(key) {
      if (fail) throw new Error("kv down");
      return key === "disabled-hosts" ? JSON.stringify(["api.mangadex.org"]) : null;
    },
  };
  const harness = await createHarness({ kv });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
  fail = true;
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
});

test("every error response keeps the CORS header the browser needs", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(
    targetRequest("https://evil.example.com/", harness.token),
  );
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("log events carry the host and status, never the URL or token", async () => {
  const harness = await createHarness({ handler: () => jsonResponse({ ok: true }) });
  await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  const serialized = JSON.stringify(harness.logs);
  assert.equal(serialized.includes("token"), false);
  assert.equal(serialized.includes("manga?limit=1"), false);
  assert.ok(harness.logs.some((event) => event.event === "upstream"));
  assert.ok(harness.logs.some((event) => event.host === "api.mangadex.org"));
});

test("community recipe hosts are refused without an upstream request", async () => {
  const harness = await createHarness({ handler: () => jsonResponse({ data: [] }) });
  const response = await harness.gateway.handle(
    targetRequest(COMICK, harness.token, {}, { providerId: "comick-recipe", version: null }),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "plan_not_found");
  assert.equal(upstreamCalls(harness.calls, "api.comick.dev").length, 0);
});

// Edge-case hunt (#500): free-tier quotas and failure diagnostics.

test("the kill switch reads KV at most once per cache window, not on every request", async () => {
  // Free KV allows 100,000 reads a day; three reads (hosts, users, sessions)
  // per request would spend it at ~33,000 requests, a third of the Workers
  // allowance the daily budget is sized for — hence once per window.
  let reads = 0;
  const kv = {
    async get(key) {
      if (key.startsWith("disabled-")) reads += 1;
      return null;
    },
  };
  const harness = await createHarness({ kv });
  for (let index = 0; index < 5; index += 1) {
    assert.equal(
      (await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status,
      200,
    );
  }
  assert.equal(reads, 7);
  harness.clock.advance(31_000);
  await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(reads, 14);
});

test("a takedown written to KV applies within the cache window", async () => {
  const values = {};
  const harness = await createHarness({ kv: kvStub(values) });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  values["disabled-hosts"] = JSON.stringify(["api.mangadex.org"]);
  harness.clock.advance(31_000);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
});

test("a cold KV read failure fails closed, then a successful read applies", async () => {
  let fail = true;
  let reads = 0;
  const kv = {
    async get(key) {
      reads += 1;
      if (fail) throw new Error("kv quota exceeded");
      return key === "disabled-hosts" ? JSON.stringify(["api.mangadex.org"]) : null;
    },
  };
  const harness = await createHarness({ kv });
  const cold = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(cold.status, 503);
  assert.equal((await cold.json()).error, "gateway_unavailable");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
  fail = false;
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
  assert.ok(reads > 0);
});

test("a CORS preflight answers at the edge without touching the quota DO or daily budget", async () => {
  // OPTIONS preflights return 204 at the edge without serializing through the
  // global Quota Durable Object or double-counting against the daily budget.
  let quotaCalls = 0;
  const baseQuota = createQuotaNamespace({ DAILY_BUDGET: "1" });
  const countingNamespace = {
    idFromName: (name) => baseQuota.namespace.idFromName(name),
    get: (id) => {
      const stub = baseQuota.namespace.get(id);
      return {
        fetch: (request) => {
          quotaCalls += 1;
          return stub.fetch(request);
        },
      };
    },
  };
  const harness = await createHarness({
    env: { DAILY_BUDGET: "1", DAILY_BUDGET_RESERVE: "0" },
    quotaNamespace: countingNamespace,
  });
  const preflight = await harness.gateway.handle(
    new Request(`https://gateway.test/fetch?url=${encodeURIComponent(MANGADEX)}`, {
      method: "OPTIONS",
    }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(quotaCalls, 0);
  const fetched = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(fetched.status, 200);
  const overBudget = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(overBudget.status, 503);
  assert.equal((await overBudget.json()).error, "budget_reached");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

test("a preflight answer is cacheable so a repeated URL is not preflighted again", async () => {
  const { gateway } = await createHarness({});
  const response = await gateway.handle(
    new Request("https://gateway.test/fetch", { method: "OPTIONS" }),
  );
  assert.ok(Number(response.headers.get("access-control-max-age")) >= 600);
});

test("an unreachable account check is logged with its stage", async () => {
  const harness = await createHarness({ invited: "unreachable" });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_unavailable");
  const refused = harness.logs.find((event) => event.event === "auth_refused");
  assert.equal(refused?.reason, "account_fetch");
});
