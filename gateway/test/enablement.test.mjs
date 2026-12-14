/**
 * S14 kill-switch, route-enablement and fixed-registry semantics.
 *
 * Disabled/expired/unreviewed routes fail closed with a typed refusal and zero
 * upstream calls; the KV emergency keys can disable the entire proxy, a host, a
 * provider (id / @version / #digest) or one route; a cold KV failure refuses
 * closed while a warm failed refresh keeps the previously applied takedown.
 */
import assert from "node:assert/strict";
import test from "node:test";

import policyArtifact from "../policy.json" with { type: "json" };
import {
  createClock,
  createHarness,
  createPolicyArtifact,
  kvStub,
  targetRequest,
  upstreamCalls,
} from "./harness.mjs";

const SEARCH = "https://api.mangadex.org/manga?limit=1";
const PAGES = "https://api.mangadex.org/at-home/server/chapter-1";
const MANGADEX_DIGEST = policyArtifact.entries[0].digest;

function jsonResponse(body = { ok: true }) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function reviewedPolicy(entryOverrides = {}, operationOverride = {}) {
  const document = {
    schemaVersion: 2,
    id: "reviewed",
    version: "1.0.0",
    domains: ["api.mangadex.org"],
    operations: {
      search: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.mangadex.org/manga?limit={limit}" },
        ...(operationOverride.search ?? {}),
      },
      pages: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.mangadex.org/at-home/server/{chapterId}" },
        ...(operationOverride.pages ?? {}),
      },
    },
    ...(entryOverrides.document ?? {}),
  };
  return createPolicyArtifact([
    {
      providerId: "reviewed",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      ...entryOverrides,
      document,
    },
  ]);
}

const IDENTITY = { providerId: "reviewed", version: "1.0.0" };

test("a policy-disabled route fails closed typed with zero upstream requests", async () => {
  const policy = await reviewedPolicy({ enabled: false });
  const harness = await createHarness({ policy, handler: jsonResponse });
  const response = await harness.gateway.handle(
    targetRequest(SEARCH, harness.token, {}, { ...IDENTITY, operation: "search" }),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "route_disabled");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("policy validity windows fail closed before and after the reviewed period", async () => {
  const clock = createClock();
  const now = clock.now();
  const before = await reviewedPolicy({ validFrom: new Date(now + 60_000).toISOString() });
  const early = await createHarness({ clock, policy: before, handler: jsonResponse });
  const earlyResponse = await early.gateway.handle(
    targetRequest(SEARCH, early.token, {}, { ...IDENTITY, operation: "search" }),
  );
  assert.equal(earlyResponse.status, 403);
  assert.equal((await earlyResponse.json()).error, "route_disabled");
  assert.equal(upstreamCalls(early.calls, "api.mangadex.org").length, 0);

  const expired = await reviewedPolicy({ validUntil: new Date(now - 1_000).toISOString() });
  const late = await createHarness({ clock, policy: expired, handler: jsonResponse });
  const lateResponse = await late.gateway.handle(
    targetRequest(SEARCH, late.token, {}, { ...IDENTITY, operation: "search" }),
  );
  assert.equal(lateResponse.status, 403);
  assert.equal((await lateResponse.json()).error, "route_disabled");
  assert.equal(upstreamCalls(late.calls, "api.mangadex.org").length, 0);

  const valid = await reviewedPolicy({
    validFrom: new Date(now - 60_000).toISOString(),
    validUntil: new Date(now + 60_000).toISOString(),
  });
  const live = await createHarness({ clock, policy: valid, handler: jsonResponse });
  assert.equal(
    (
      await live.gateway.handle(
        targetRequest(SEARCH, live.token, {}, { ...IDENTITY, operation: "search" }),
      )
    ).status,
    200,
  );
});

test("disabledOperations disables only that operation, explicitly or by URL match", async () => {
  const policy = await reviewedPolicy({ disabledOperations: ["pages"] });
  const harness = await createHarness({ policy, handler: jsonResponse });
  const search = await harness.gateway.handle(
    targetRequest(SEARCH, harness.token, {}, { ...IDENTITY, operation: "search" }),
  );
  assert.equal(search.status, 200);

  const explicitPages = await harness.gateway.handle(
    targetRequest(PAGES, harness.token, {}, { ...IDENTITY, operation: "pages" }),
  );
  assert.equal(explicitPages.status, 403);
  assert.equal((await explicitPages.json()).error, "route_disabled");

  const inferredPages = await harness.gateway.handle(
    targetRequest(PAGES, harness.token, {}, IDENTITY),
  );
  assert.equal(inferredPages.status, 403);
  assert.equal((await inferredPages.json()).error, "route_disabled");
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

test("KV disabled-providers matches provider, @version and #digest with zero fetch", async () => {
  for (const token of ["mangadex", "mangadex@0.1.1", `mangadex#${MANGADEX_DIGEST}`]) {
    const harness = await createHarness({
      kv: kvStub({ "disabled-providers": JSON.stringify([token]) }),
      handler: jsonResponse,
    });
    const response = await harness.gateway.handle(targetRequest(SEARCH, harness.token));
    assert.equal(response.status, 404, token);
    const body = await response.json();
    assert.equal(body.error, "not_available", token);
    assert.equal(body.scope, "provider", token);
    assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0, token);
  }
});

test("KV disabled-routes kills one route (provider:op, @version and #digest forms) only", async () => {
  for (const token of [
    "mangadex:search",
    "mangadex@0.1.1:search",
    `mangadex#${MANGADEX_DIGEST}:search`,
  ]) {
    const harness = await createHarness({
      kv: kvStub({ "disabled-routes": JSON.stringify([token]) }),
      handler: jsonResponse,
    });
    const killed = await harness.gateway.handle(
      targetRequest(SEARCH, harness.token, {}, { operation: "search" }),
    );
    assert.equal(killed.status, 404, token);
    const body = await killed.json();
    assert.equal(body.scope, "route", token);
    const other = await harness.gateway.handle(
      targetRequest(
        "https://api.mangadex.org/at-home/server/chapter-1",
        harness.token,
        {},
        { operation: "pages" },
      ),
    );
    assert.equal(other.status, 200, token);
    assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1, token);
  }
});

test("the whole-proxy kill fails closed 503 while false/0 keep the proxy open", async () => {
  const killed = await createHarness({
    kv: kvStub({ "disabled-gateway": "1" }),
    handler: jsonResponse,
  });
  const response = await killed.gateway.handle(targetRequest(SEARCH, killed.token));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "gateway_disabled");
  assert.equal(upstreamCalls(killed.calls, "api.mangadex.org").length, 0);

  for (const value of ["false", "0", "off", ""]) {
    const open = await createHarness({
      kv: kvStub({ "disabled-gateway": value }),
      handler: jsonResponse,
    });
    const result = await open.gateway.handle(targetRequest(SEARCH, open.token));
    assert.equal(result.status, 200, value);
  }
});

test("a warm KV failure keeps the applied takedown; a cold failure refuses closed", async () => {
  let fail = false;
  let reads = 0;
  const kv = {
    async get(key) {
      reads += 1;
      if (fail) throw new Error("kv quota exceeded");
      return key === "disabled-routes" ? JSON.stringify(["mangadex:search"]) : null;
    },
  };
  const harness = await createHarness({ kv, handler: jsonResponse });
  assert.equal((await harness.gateway.handle(targetRequest(SEARCH, harness.token))).status, 404);
  fail = true;
  harness.clock.advance(31_000);
  const stillKilled = await harness.gateway.handle(targetRequest(SEARCH, harness.token));
  assert.equal(stillKilled.status, 404);

  const coldHarness = await createHarness({
    kv: {
      async get() {
        throw new Error("kv down");
      },
    },
    handler: jsonResponse,
  });
  const cold = await coldHarness.gateway.handle(targetRequest(SEARCH, coldHarness.token));
  assert.equal(cold.status, 503);
  assert.equal((await cold.json()).error, "gateway_unavailable");
  assert.equal(upstreamCalls(coldHarness.calls, "api.mangadex.org").length, 0);
  assert.ok(reads > 0);
});

test("the fixed registry route serves only reviewed entries and never proxies URLs", async () => {
  const harness = await createHarness({ handler: jsonResponse });
  const response = await harness.gateway.handle(
    new Request("https://gateway.test/registry/mangadex/1"),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.policyVersion, 1);
  assert.equal(body.minimumClientVersion, 2);
  assert.equal(body.entry.providerId, "mangadex");
  assert.equal(body.entry.version, "0.1.1");
  assert.equal(body.entry.digest, MANGADEX_DIGEST);
  assert.equal(body.entry.enabled, true);
  assert.deepEqual(body.entry.operations, ["search", "detail", "chapters", "pages"]);
  assert.deepEqual(body.entry.resources, ["cover", "page"]);
  assert.equal(body.entry.document, undefined);

  for (const path of [
    "/registry/mangadex/2",
    "/registry/comick-recipe/1",
    "/registry/https%3A%2F%2Fevil.example/1",
    "/registry/mangadex/1/extra",
  ]) {
    const missing = await harness.gateway.handle(new Request(`https://gateway.test${path}`));
    assert.equal(missing.status, 404, path);
  }
  const post = await harness.gateway.handle(
    new Request("https://gateway.test/registry/mangadex/1", { method: "POST" }),
  );
  assert.equal(post.status, 405);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});
