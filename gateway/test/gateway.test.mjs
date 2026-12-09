import assert from "node:assert/strict";
import test from "node:test";

import {
  createHarness,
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

test("GET /health needs no auth and reports configuration", async () => {
  const { gateway } = await createHarness({});
  const response = await gateway.handle(healthRequest());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.equal(body.authConfigured, true);
  assert.ok(body.allowlistedHosts >= 5);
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

test("an unknown path is 404 and a non-GET /fetch is 405", async () => {
  const { gateway } = await createHarness({});
  assert.equal((await gateway.handle(new Request("https://gateway.test/nope"))).status, 404);
  const post = await gateway.handle(
    new Request("https://gateway.test/fetch?url=https://api.mangadex.org/", { method: "POST" }),
  );
  assert.equal(post.status, 405);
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

test("an allowlisted host streams the upstream response with a real User-Agent", async () => {
  const harness = await createHarness({
    handler: () => jsonResponse({ result: "ok" }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(await response.json(), { result: "ok" });

  const [upstream] = upstreamCalls(harness.calls, "api.mangadex.org");
  assert.ok(upstream);
  assert.match(upstream.headers.get("user-agent") ?? "", /^MangaVerse\//);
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
  assert.equal((await response.json()).error, "not_allowlisted");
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
        { status: 200, headers: { "content-type": "image/jpeg" } },
      ),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 200);
  await assert.rejects(() => response.arrayBuffer());
});

test("an upstream 429 with Retry-After parks the host", async () => {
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
    env: { USER_RPM: "20", HOST_RPM: "1" },
    handler: () => jsonResponse({ ok: true }),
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

test("comick hosts are allowlisted too", async () => {
  const harness = await createHarness({ handler: () => jsonResponse({ data: [] }) });
  const response = await harness.gateway.handle(targetRequest(COMICK, harness.token));
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls(harness.calls, "api.comick.dev").length, 1);
});

// Edge-case hunt (#500): free-tier quotas and failure diagnostics.

test("the kill switch reads KV at most once per cache window, not on every request", async () => {
  // Free KV allows 100,000 reads a day; two reads per request would spend it at
  // 50,000 requests, half the Workers allowance the daily budget is sized for.
  let reads = 0;
  const kv = {
    async get() {
      reads += 1;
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
  assert.equal(reads, 2);
  harness.clock.advance(31_000);
  await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(reads, 4);
});

test("a takedown written to KV applies within the cache window", async () => {
  const values = {};
  const harness = await createHarness({ kv: kvStub(values) });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  values["disabled-hosts"] = JSON.stringify(["api.mangadex.org"]);
  harness.clock.advance(31_000);
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
});

test("a failed KV read is retried on the next request instead of cached", async () => {
  let fail = true;
  const kv = {
    async get(key) {
      if (fail) throw new Error("kv quota exceeded");
      return key === "disabled-hosts" ? JSON.stringify(["api.mangadex.org"]) : null;
    },
  };
  const harness = await createHarness({ kv });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  fail = false;
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 404);
});

test("a CORS preflight counts against the daily budget like any Worker request", async () => {
  // Every /fetch carries Authorization, so the browser preflights each distinct URL;
  // the Workers free allowance counts those OPTIONS requests too.
  const harness = await createHarness({ env: { DAILY_BUDGET: "1" } });
  const preflight = await harness.gateway.handle(
    new Request(`https://gateway.test/fetch?url=${encodeURIComponent(MANGADEX)}`, {
      method: "OPTIONS",
    }),
  );
  assert.equal(preflight.status, 204);
  const fetched = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(fetched.status, 503);
  assert.equal((await fetched.json()).error, "budget_reached");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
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
