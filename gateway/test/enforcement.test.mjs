/**
 * S14a gateway-side boundary enforcement, independent of client assertions.
 * Every refused request must make zero upstream requests; a client claiming a
 * different operation/digest/provider/header/language can only narrow, never
 * widen, the reviewed plan.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { WEB_TRAFFIC_ACCEPT_LANGUAGE, WEB_TRAFFIC_USER_AGENT } from "../src/web-traffic-headers.ts";
import { createHarness, createPolicyArtifact, targetRequest, upstreamCalls } from "./harness.mjs";

const MANGADEX_SEARCH =
  "https://api.mangadex.org/manga?limit=1&includes[]=cover_art&contentRating[]=safe";
const MANGADEX_DETAIL =
  "https://api.mangadex.org/manga/manga-1?includes[]=cover_art&includes[]=author&includes[]=artist";

function upstreamTotal(calls) {
  return calls.filter((call) => !call.url.includes("project.test")).length;
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

async function denied(harness, target, identity) {
  const before = upstreamTotal(harness.calls);
  const response = await harness.gateway.handle(targetRequest(target, harness.token, {}, identity));
  const body = await response.json();
  assert.equal(
    upstreamTotal(harness.calls),
    before,
    `${response.status} ${body.error} made an upstream call`,
  );
  return { response, body };
}

test("the permissive legacy /fetch?url= form is retired and fails closed", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(
    new Request(`https://gateway.test/fetch?url=${encodeURIComponent(MANGADEX_SEARCH)}`, {
      headers: { authorization: `Bearer ${harness.token}` },
    }),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "plan_required");
  assert.equal(upstreamTotal(harness.calls), 0);
});

test("unknown provider, version, operation and digest fail closed typed with zero fetch", async () => {
  const harness = await createHarness({});
  for (const [identity, error] of [
    [{ providerId: "comick-recipe", version: "1.0.0" }, "plan_not_found"],
    [{ version: "9.9.9" }, "plan_not_found"],
    [{ operation: "login" }, "plan_not_found"],
    [{ digest: "f".repeat(64) }, "plan_mismatch"],
    [{ digest: "not-a-digest" }, "plan_mismatch"],
  ]) {
    const { response, body } = await denied(harness, MANGADEX_SEARCH, identity);
    assert.equal(response.status, 403);
    assert.equal(body.error, error);
  }
});

test("a typed browseLatest operation selects its reviewed plan without lowercasing", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "browse-alpha",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "browse-alpha",
        version: "1.0.0",
        domains: ["api.mangadex.org"],
        operations: {
          browseLatest: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "GET",
              url: "https://api.mangadex.org/titles?page={page}",
            },
            language: { mode: "one", queryParam: "lang" },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({ policy });
  const response = await harness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/titles?page=1&lang=en",
      harness.token,
      {},
      {
        providerId: "browse-alpha",
        version: "1.0.0",
        operation: "browseLatest",
        digest: policy.entries[0].digest,
      },
    ),
  );
  assert.equal(response.status, 200);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

test("a digested tuple works only for the exact reviewed provider/version/document", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "alpha",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "alpha",
        version: "1.0.0",
        domains: ["api.mangadex.org"],
        operations: {
          search: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://api.mangadex.org/manga?limit={limit}" },
          },
        },
      },
    },
    {
      providerId: "beta",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "beta",
        version: "1.0.0",
        domains: ["api.mangadex.org"],
        operations: {
          search: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://api.mangadex.org/other/{id}" },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({ policy });
  const digestAlpha = policy.entries[0].digest;
  const digestBeta = policy.entries[1].digest;

  const ok = await harness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/manga?limit=1",
      harness.token,
      {},
      {
        providerId: "alpha",
        version: "1.0.0",
        digest: digestAlpha,
        operation: "search",
      },
    ),
  );
  assert.equal(ok.status, 200);

  // Cross-provider confused deputy: alpha's plan identity cannot fetch beta's
  // destination and beta's digest cannot claim alpha's provider.
  const crossDigest = await denied(harness, "https://api.mangadex.org/manga?limit=1", {
    providerId: "alpha",
    version: "1.0.0",
    digest: digestBeta,
    operation: "search",
  });
  assert.equal(crossDigest.body.error, "plan_mismatch");
  const crossPath = await denied(harness, "https://api.mangadex.org/other/id-1", {
    providerId: "alpha",
    version: "1.0.0",
    digest: digestAlpha,
    operation: "search",
  });
  assert.equal(crossPath.body.error, "plan_denied");
  assert.equal(crossPath.body.constraint, "path");
});

test("a forged operation or URL path cannot widen the reviewed plan", async () => {
  const harness = await createHarness({});
  const wrongOp = await denied(harness, MANGADEX_SEARCH, { operation: "detail" });
  assert.equal(wrongOp.response.status, 403);
  assert.equal(wrongOp.body.error, "plan_denied");
  assert.equal(wrongOp.body.constraint, "path");

  for (const target of [
    "https://api.mangadex.org/manga/one/extra",
    "https://api.mangadex.org/manga/../at-home/server/x",
    "https://api.mangadex.org/manga/%2e%2e%2fsecret",
    "https://api.mangadex.org/manga/a%2fb",
    "https://api.mangadex.org/manga/a%252fb",
    "https://api.mangadex.org/manga/a%255c%255cb",
    "https://api.mangadex.org/manga/a\\b",
  ]) {
    const { response, body } = await denied(harness, target, { operation: "detail" });
    assert.equal(response.status, 403, target);
    assert.equal(body.error, "plan_denied", target);
  }
});

test("typed operation mismatch refuses instead of widening through URL inference", async () => {
  const harness = await createHarness({});
  const before = upstreamTotal(harness.calls);
  const response = await harness.gateway.handle(
    targetRequest(MANGADEX_DETAIL, harness.token, {}, { operation: "search" }),
  );
  const body = await response.json();
  assert.equal(response.status, 403);
  assert.equal(body.error, "plan_denied");
  assert.equal(body.constraint, "path");
  assert.equal(upstreamTotal(harness.calls), before);

  // The same URL under an untyped legacy request resolves through inference.
  const inferred = await harness.gateway.handle(targetRequest(MANGADEX_DETAIL, harness.token));
  assert.equal(inferred.status, 200);
});

test("encoded separators, semicolons, fragments, whitespace, credentials and ports are refused", async () => {
  const harness = await createHarness({});
  const cases = [
    ["https://api.mangadex.org:8443/manga?limit=1", "plan_denied"],
    ["http://api.mangadex.org/manga?limit=1", "bad_url"],
    ["https://user:pass@api.mangadex.org/manga?limit=1", "bad_url"],
    ["https://api.mangadex.org/manga?limit=1#frag", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1;undeclared=2", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1%3Bundeclared=2", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1%253Bundeclared=2", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1%0d%0aSet-Cookie:x", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1 ", "plan_denied"],
    ["https://api.mangadex.org/manga?limit=1&undeclared=2", "plan_denied"],
    ["https://api.mangadex.org/manga?includes[]=evil", "plan_denied"],
    ["https://api.mangadex.org/manga?contentRating[]=unicorn", "plan_denied"],
    [`https://api.mangadex.org/manga?${Array(101).fill("limit=1").join("&")}`, "plan_denied"],
  ];
  for (const [target, error] of cases) {
    const { response, body } = await denied(harness, target, { operation: "search" });
    assert.equal(response.status, error === "bad_url" ? 400 : 403, target);
    assert.equal(body.error, error, target);
  }

  const trailingSlash = await denied(harness, "https://api.mangadex.org/manga/?limit=1", {
    operation: "search",
  });
  assert.equal(trailingSlash.body.error, "plan_denied");
  assert.equal(trailingSlash.body.constraint, "path");
});

test("no other method reaches a route, and undeclared query/headers/method claims are refused", async () => {
  const harness = await createHarness({});
  for (const method of ["PUT", "PATCH", "DELETE", "HEAD"]) {
    const response = await harness.gateway.handle(
      new Request(
        `https://gateway.test/fetch?provider=mangadex&version=0.1.3&operation=search&url=${encodeURIComponent(MANGADEX_SEARCH)}`,
        { method, headers: { authorization: `Bearer ${harness.token}` } },
      ),
    );
    assert.equal(response.status, 405, method);
  }
  const methodSmuggle = await denied(harness, MANGADEX_SEARCH, {
    operation: "search",
    headersParam: { accept: "application/json" },
    // an extra query parameter is an undeclared query name, never a method switch
  });
  assert.equal(methodSmuggle.body.constraint, "header");
  assert.equal(upstreamTotal(harness.calls), 0);
});

test("language mode/count constraints are enforced at the gateway boundary with zero fetch", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "lang",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "lang",
        version: "1.0.0",
        domains: ["api.example.com"],
        operations: {
          search: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://api.example.com/search?q={query}" },
            language: { mode: "repeated", queryParam: "language" },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({ policy, handler: () => jsonResponse({ ok: true }) });
  const identity = { providerId: "lang", version: "1.0.0", operation: "search" };
  const ok = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/search?q=one&language=en&language=es-419",
      harness.token,
      {},
      identity,
    ),
  );
  assert.equal(ok.status, 200);

  const many = new URL("https://api.example.com/search?q=one");
  for (let index = 0; index < 17; index += 1) many.searchParams.append("language", "en");
  for (const [target, constraint] of [
    ["https://api.example.com/search?q=one", "language"],
    ["https://api.example.com/search?q=one&language=", "language"],
    ["https://api.example.com/search?q=one&language=en;evil", "url"],
    [many.toString(), "query"],
    [
      "https://api.example.com/search?q=one&language=en-US-extra-extra-extra-extra-extra-extra",
      "language",
    ],
  ]) {
    const result = await denied(harness, target, identity);
    assert.equal(result.response.status, 403, target);
    assert.equal(result.body.error, "plan_denied", target);
    if (result.body.constraint !== undefined) {
      assert.ok(["url", "query", "language"].includes(result.body.constraint), target);
    }
  }
});

test("a declared header subset is validated, reviewed values apply, and caller values are never forwarded", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "header",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "header",
        version: "1.0.0",
        domains: ["api.example.com"],
        operations: {
          search: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "GET",
              url: "https://api.example.com/search?q={query}",
              headers: { accept: "application/json" },
            },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({ policy, handler: () => jsonResponse({ ok: true }) });
  const identity = {
    providerId: "header",
    version: "1.0.0",
    operation: "search",
    headersParam: { accept: "application/json" },
  };
  const response = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/search?q=one",
      harness.token,
      { headers: { cookie: "a=b", "x-client": "1" } },
      identity,
    ),
  );
  assert.equal(response.status, 200);
  const [upstream] = upstreamCalls(harness.calls, "api.example.com");
  assert.ok(upstream);
  assert.equal(upstream.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.doesNotMatch(upstream.headers.get("user-agent") ?? "", /MangaVerse/i);
  assert.equal(upstream.headers.get("accept"), "application/json");
  assert.equal(upstream.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);
  assert.equal(upstream.headers.get("accept-encoding"), "gzip, br");
  assert.equal(upstream.headers.get("cookie"), null);
  assert.equal(upstream.headers.get("authorization"), null);
  assert.equal(upstream.headers.get("x-client"), null);

  // Even for a declared header name, caller-supplied values are never forwarded upstream.
  const spoofed = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/search?q=two",
      harness.token,
      {},
      { ...identity, headersParam: { accept: "text/spoofed" } },
    ),
  );
  assert.equal(spoofed.status, 200);
  const [, secondUpstream] = upstreamCalls(harness.calls, "api.example.com");
  assert.ok(secondUpstream);
  assert.equal(secondUpstream.headers.get("accept"), "application/json");

  for (const headersParam of [
    { authorization: "Bearer x" },
    { cookie: "a=b" },
    { accept: "application/json", "x-extra": "1" },
    { accept: "application/json\r\nX-Injected: 1" },
  ]) {
    const result = await denied(harness, "https://api.example.com/search?q=one", {
      ...identity,
      headersParam,
    });
    assert.equal(result.response.status, 403);
    assert.equal(result.body.error, "plan_denied");
    assert.equal(result.body.constraint, "header");
  }
});

test("a redirect outside the reviewed edge/path/query is refused before the next hop", async () => {
  const harness = await createHarness({
    handler: (url) =>
      url.startsWith("https://api.mangadex.org/")
        ? new Response(null, {
            status: 302,
            headers: { location: "https://uploads.mangadex.org/secret/1.jpg" },
          })
        : new Response("leak"),
  });
  const response = await harness.gateway.handle(
    targetRequest(MANGADEX_SEARCH, harness.token, {}, { operation: "search" }),
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "redirect_not_allowed");
  assert.equal(upstreamCalls(harness.calls, "uploads.mangadex.org").length, 0);
});

test("an upstream content type outside the reviewed plan is never streamed", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response("<script>alert(1)</script>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  });
  const response = await harness.gateway.handle(
    targetRequest(MANGADEX_SEARCH, harness.token, {}, { operation: "search" }),
  );
  assert.equal(response.status, 502);
  assert.equal((await response.json()).error, "content_type_not_allowed");
});
