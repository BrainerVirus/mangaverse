/**
 * G1a official-family gateway policy, policy-derived Referer, per-provider
 * User-Agent, wildcard tail resource paths, and W6 HTML/browse metadata cache.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { compileReviewedDocument, matchesPathTemplate } from "../src/plan.ts";
import { createHarness, createPolicyArtifact, targetRequest, upstreamCalls } from "./harness.mjs";

const HIGH_LIMITS = {
  USER_RPM: "1000",
  USER_BURST: "100",
  HOST_RPM: "1000",
  HOST_BURST: "100",
  HOST_CONCURRENCY: "16",
};

function htmlResponse(body = "<html>ok</html>", status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

function jsonResponse(body = { data: [] }, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function imageResponse(bytes = new Uint8Array([0xff, 0xd8, 0xff]), status = 200) {
  return new Response(bytes, {
    status,
    headers: { "content-type": "image/jpeg" },
  });
}

test("G1a: committed official-family operations and resources proxy cleanly", async () => {
  const seen = [];
  const harness = await createHarness({
    env: HIGH_LIMITS,
    handler: (url, init) => {
      seen.push({ url, headers: init?.headers ?? {} });
      if (url.includes("api.asurascans.com")) return jsonResponse({ data: [] });
      if (url.endsWith(".jpg") || url.endsWith(".webp")) return imageResponse();
      return htmlResponse("<html>ok</html>");
    },
  });

  const cases = [
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "search",
      url: "https://manhwaus.net/search/?s=solo",
      expectReferer: undefined,
    },
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "browseLatest",
      url: "https://manhwaus.net/webtoons/page/1/?orderby=latest",
      expectReferer: undefined,
    },
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "cover",
      url: "https://img.manhwaus.net/wp-content/uploads/2026/01/cover.jpg",
      expectReferer: undefined,
    },
    {
      providerId: "asurascans",
      version: "1.0.0",
      operation: "search",
      url: "https://api.asurascans.com/api/search?q=solo&limit=20&offset=0",
      expectReferer: undefined,
    },
    {
      providerId: "asurascans",
      version: "1.0.0",
      operation: "pages",
      url: "https://asurascans.com/comics/solo-leveling/chapter/1",
      expectReferer: undefined,
    },
    {
      providerId: "asurascans",
      version: "1.0.0",
      operation: "page",
      url: "https://cdn.asurascans.com/storage/media/1/01.webp",
      expectReferer: undefined,
    },
    {
      providerId: "apollcomics",
      version: "1.0.0",
      operation: "browsePopular",
      url: "https://apollcomics.es/page/1/?s=&post_type=wp-manga&m_orderby=views",
      expectReferer: undefined,
    },
    {
      providerId: "apollcomics",
      version: "1.0.0",
      operation: "page",
      url: "https://cdn.vermanhwa.com/manga_1/chapter_1/01.jpg",
      expectReferer: undefined,
    },
    {
      providerId: "mangagoku",
      version: "1.0.0",
      operation: "search",
      url: "https://www.mangagoku.com/search?q=solo&page=1",
      expectReferer: undefined,
    },
    {
      providerId: "mangagoku",
      version: "1.0.0",
      operation: "page",
      url: "https://cdn.2xstorage.com/chapters/123/001.jpg",
      expectReferer: "https://www.mangagoku.com/",
    },
    {
      providerId: "mangagoku",
      version: "1.0.0",
      operation: "cover",
      url: "https://img.waitst.com/covers/abc/thumb.webp",
      expectReferer: "https://www.mangagoku.com/",
    },
  ];

  for (const item of cases) {
    const before = seen.length;
    const response = await harness.gateway.handle(
      targetRequest(
        item.url,
        harness.token,
        { headers: { referer: "https://attacker.example/spoof" } },
        {
          providerId: item.providerId,
          version: item.version,
          operation: item.operation,
        },
      ),
    );
    assert.equal(
      response.status,
      200,
      `${item.providerId}/${item.operation} failed: ${await response.clone().text()}`,
    );
    assert.equal(seen.length, before + 1);
    const sentHeaders = seen[seen.length - 1].headers;
    assert.equal(
      sentHeaders["referer"],
      item.expectReferer,
      `${item.providerId}/${item.operation} referer mismatch`,
    );
  }
});

test("G1a: Desktop-only official family (remanga) and unreviewed providers are refused with zero upstream calls", async () => {
  const harness = await createHarness({ env: HIGH_LIMITS });
  const refused = [
    {
      providerId: "remanga",
      version: "1.0.0",
      operation: "search",
      url: "https://api.remanga.org/api/v2/search/?query=solo",
    },
    {
      providerId: "community-random",
      version: "1.0.0",
      operation: "search",
      url: "https://example.org/search?q=solo",
    },
  ];
  for (const item of refused) {
    const response = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    assert.equal(response.status, 403);
    assert.equal(upstreamCalls(harness.calls, new URL(item.url).hostname).length, 0);
  }
});

test("G1a: per-provider userAgent from reviewed policy overrides default UA", async () => {
  const seen = [];
  const doc = {
    schemaVersion: 2,
    id: "customua",
    name: "Custom UA provider",
    version: "1.0.0",
    source: "https://manhwaus.net",
    userAgent: "MangaVerse-Custom/1.0",
    domains: ["manhwaus.net"],
    languages: ["en"],
    capabilities: ["search"],
    operations: {
      search: {
        response: "html",
        contentTypes: ["text/html"],
        request: {
          method: "GET",
          url: "https://manhwaus.net/search/?s={query}",
          params: { query: { type: "string" } },
        },
      },
    },
  };
  const policy = await createPolicyArtifact([
    {
      providerId: "customua",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: doc,
    },
  ]);
  const harness = await createHarness({
    policy,
    env: HIGH_LIMITS,
    handler: (url, init) => {
      seen.push({ url, headers: init?.headers ?? {} });
      return htmlResponse();
    },
  });

  const response = await harness.gateway.handle(
    targetRequest(
      "https://manhwaus.net/search/?s=test",
      harness.token,
      {},
      { providerId: "customua", version: "1.0.0", operation: "search" },
    ),
  );
  assert.equal(response.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers["user-agent"], "MangaVerse-Custom/1.0");
});

test("G1a: wildcard tail path templates match multi-segment resource paths and reject traversal or operation use", () => {
  assert.equal(matchesPathTemplate("/a/b/c/cover.jpg", "/{*path}"), true);
  assert.equal(matchesPathTemplate("/cover.jpg", "/{*path}"), true);
  assert.equal(matchesPathTemplate("/storage/media/1/01.webp", "/storage/{*rest}"), true);
  assert.equal(matchesPathTemplate("/storage/", "/storage/{*rest}"), false);
  assert.equal(matchesPathTemplate("/a//b.jpg", "/{*path}"), false);
  assert.equal(matchesPathTemplate("/a/../b.jpg", "/{*path}"), false);
  assert.equal(matchesPathTemplate("/a/%2e%2e/b.jpg", "/{*path}"), false);

  const badOpDoc = {
    schemaVersion: 2,
    id: "badop",
    version: "1.0.0",
    domains: ["manhwaus.net"],
    languages: ["en"],
    operations: {
      search: {
        response: "html",
        contentTypes: ["text/html"],
        request: {
          method: "GET",
          url: "https://manhwaus.net/{*rest}",
        },
      },
    },
  };
  const compiled = compileReviewedDocument(badOpDoc);
  assert.equal(compiled.ok, false);
});

test("G1a: W6 metadata cache covers browseLatest, browsePopular, and HTML metadata by default (180 s TTL), respects Cache-Control, and never caches pages or images", async () => {
  const harness = await createHarness({
    env: { ...HIGH_LIMITS },
    handler: (url) => {
      if (url.endsWith(".jpg")) return imageResponse();
      if (url.includes("private-html")) {
        return htmlResponse("<html>private</html>", 200, {
          "cache-control": "private, max-age=60",
        });
      }
      if (url.includes("nostore-html")) {
        return htmlResponse("<html>no-store</html>", 200, { "cache-control": "no-store" });
      }
      return htmlResponse(`<html>${url}</html>`);
    },
  });

  const cachedUrls = [
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "browseLatest",
      url: "https://manhwaus.net/webtoons/page/1/?orderby=latest",
    },
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "browsePopular",
      url: "https://manhwaus.net/webtoons/page/1/?orderby=trending",
    },
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "detail",
      url: "https://manhwaus.net/webtoon/solo-leveling/",
    },
  ];

  for (const item of cachedUrls) {
    const before = upstreamCalls(harness.calls, "manhwaus.net").length;
    const first = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    const second = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(
      upstreamCalls(harness.calls, "manhwaus.net").length,
      before + 1,
      `${item.operation} should hit W6 cache on second request`,
    );
  }

  // Default 180 s TTL: still cached at 120 s, expired after 181 s.
  const ttlItem = cachedUrls[0];
  const beforeTtl = upstreamCalls(harness.calls, "manhwaus.net").length;
  harness.clock.advance(120_000);
  const stillCached = await harness.gateway.handle(
    targetRequest(ttlItem.url, harness.token, {}, ttlItem),
  );
  assert.equal(stillCached.status, 200);
  assert.equal(upstreamCalls(harness.calls, "manhwaus.net").length, beforeTtl);
  harness.clock.advance(61_000);
  const refetched = await harness.gateway.handle(
    targetRequest(ttlItem.url, harness.token, {}, ttlItem),
  );
  assert.equal(refetched.status, 200);
  assert.equal(upstreamCalls(harness.calls, "manhwaus.net").length, beforeTtl + 1);

  // Cache-Control: private and no-store HTML responses must not be cached.
  for (const slug of ["private-html", "nostore-html"]) {
    const item = {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "detail",
      url: `https://manhwaus.net/webtoon/${slug}/`,
    };
    const before = upstreamCalls(harness.calls, "manhwaus.net").length;
    const first = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    const second = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(upstreamCalls(harness.calls, "manhwaus.net").length, before + 2);
  }

  // Pages and image resources must never be cached.
  const uncachedUrls = [
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "pages",
      url: "https://manhwaus.net/webtoon/solo-leveling/chapter-1/",
      host: "manhwaus.net",
    },
    {
      providerId: "manhwaus",
      version: "1.0.0",
      operation: "page",
      url: "https://img.manhwaus.net/ch/1/01.jpg",
      host: "img.manhwaus.net",
    },
  ];
  for (const item of uncachedUrls) {
    const before = upstreamCalls(harness.calls, item.host).length;
    const first = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    const second = await harness.gateway.handle(targetRequest(item.url, harness.token, {}, item));
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(
      upstreamCalls(harness.calls, item.host).length,
      before + 2,
      `${item.operation} must never be cached`,
    );
  }
});

test("G1a: compiler rejects invalid source, imageReferer, userAgent, and non-terminal wildcard templates", () => {
  const baseDoc = {
    schemaVersion: 2,
    id: "sample",
    version: "1.0.0",
    domains: ["manhwaus.net", "*.mangadex.network"],
    languages: ["en"],
    source: "https://manhwaus.net",
    operations: {
      search: {
        response: "html",
        contentTypes: ["text/html"],
        request: { method: "GET", url: "https://manhwaus.net/search" },
      },
    },
    resources: {
      cover: {
        origins: ["https://manhwaus.net"],
        pathTemplates: ["/{*path}"],
        contentTypes: ["image/*"],
      },
    },
  };

  assert.equal(compileReviewedDocument(baseDoc).ok, true);

  // Invalid source origins (wildcard host even when allowlisted, path suffix, off-domain with imageReferer, missing source with imageReferer)
  for (const badDoc of [
    { ...baseDoc, source: "https://*.mangadex.network" },
    { ...baseDoc, source: "https://manhwaus.net/evil" },
    { ...baseDoc, imageReferer: "invalid" },
    { ...baseDoc, source: undefined, imageReferer: "origin" },
    { ...baseDoc, source: "https://other.example", imageReferer: "origin" },
  ]) {
    assert.equal(compileReviewedDocument(badDoc).ok, false);
  }

  // Invalid userAgent values (empty, whitespace-only, CRLF, non-ASCII, >256 chars)
  for (const userAgent of ["", "   ", "Bad\r\nUA", "Mozilla/5.0 café", "A".repeat(257)]) {
    assert.equal(compileReviewedDocument({ ...baseDoc, userAgent }).ok, false);
  }

  // Wildcard-tail templates rejected when not the final full segment
  for (const badTemplate of ["/{*tail}/leaf.jpg", "/prefix-{*tail}"]) {
    const badResourceDoc = {
      ...baseDoc,
      resources: {
        cover: {
          origins: ["https://manhwaus.net"],
          pathTemplates: [badTemplate],
          contentTypes: ["image/*"],
        },
      },
    };
    assert.equal(compileReviewedDocument(badResourceDoc).ok, false);
  }
});

test("G1a: untyped fallback refuses disabled operation even when a wildcard resource shares its origin", async () => {
  const artifact = await createPolicyArtifact([
    {
      providerId: "mangagoku",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      disabledOperations: ["pages"],
      document: {
        schemaVersion: 2,
        id: "mangagoku",
        version: "1.0.0",
        domains: ["www.mangagoku.com"],
        languages: ["en"],
        source: "https://www.mangagoku.com",
        operations: {
          pages: {
            response: "html",
            contentTypes: ["text/html"],
            request: { method: "GET", url: "https://www.mangagoku.com/{chapter}/" },
          },
        },
        resources: {
          cover: {
            origins: ["https://www.mangagoku.com"],
            pathTemplates: ["/{*path}"],
            contentTypes: ["image/*"],
          },
        },
      },
    },
  ]);

  const harness = await createHarness({
    policy: artifact,
    env: {
      ...HIGH_LIMITS,
      GATEWAY_TRUST_ROOT: JSON.stringify({ publisherKeys: artifact.publisherKeys }),
    },
    handler: () => htmlResponse("<html>should-not-run</html>"),
  });

  // Untyped request (no operation query param) matching the disabled `pages` operation.
  const untyped = await harness.gateway.handle(
    targetRequest(
      "https://www.mangagoku.com/chapter-1/",
      harness.token,
      {},
      {
        providerId: "mangagoku",
        version: "1.0.0",
        operation: undefined,
      },
    ),
  );
  assert.equal(untyped.status, 403);
  const body = await untyped.json();
  assert.equal(body.error, "route_disabled");
  assert.equal(upstreamCalls(harness.calls, "www.mangagoku.com").length, 0);
});
