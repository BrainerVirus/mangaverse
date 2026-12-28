import assert from "node:assert/strict";
import test from "node:test";

import {
  WEB_TRAFFIC_ACCEPT as SHARED_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE as SHARED_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT as SHARED_USER_AGENT,
} from "../../packages/shared/src/web-traffic-headers.ts";
import {
  WEB_TRAFFIC_ACCEPT,
  WEB_TRAFFIC_ACCEPT_LANGUAGE,
  WEB_TRAFFIC_USER_AGENT,
} from "../src/web-traffic-headers.ts";
import { createHarness, createPolicyArtifact, targetRequest, upstreamCalls } from "./harness.mjs";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const HIGH_LIMITS = {
  ACCOUNT_RATE_PER_MINUTE: "200",
  ACCOUNT_DAILY_CAP: "2000",
  DAILY_BUDGET: "10000",
  SITE_RATE_PER_MINUTE: "120",
  SITE_CONCURRENCY: "10",
};

test("gateway web-traffic header constants stay in sync with @app/shared", () => {
  assert.equal(WEB_TRAFFIC_USER_AGENT, SHARED_USER_AGENT);
  assert.equal(WEB_TRAFFIC_ACCEPT_LANGUAGE, SHARED_ACCEPT_LANGUAGE);
  assert.deepEqual(WEB_TRAFFIC_ACCEPT, SHARED_ACCEPT);
  assert.match(WEB_TRAFFIC_USER_AGENT, /^Mozilla\/5\.0 /);
  assert.doesNotMatch(WEB_TRAFFIC_USER_AGENT, /MangaVerse/i);
});

test("gateway applies kind-appropriate web-traffic headers for HTML, JSON, declared headers and images", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "webshop",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "webshop",
        name: "Web Shop",
        version: "1.0.0",
        source: "https://shop.example.com",
        domains: ["shop.example.com", "cdn.example.com"],
        languages: ["es"],
        capabilities: ["search", "detail", "chapters", "pages"],
        operations: {
          search: {
            response: "html",
            contentTypes: ["text/html"],
            request: {
              method: "GET",
              url: "https://shop.example.com/search?q={query}",
              params: { query: { type: "string" } },
            },
          },
          detail: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "GET",
              url: "https://shop.example.com/api/title/{id}",
              params: { id: { type: "string" } },
            },
          },
          chapters: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "GET",
              url: "https://shop.example.com/api/title/{id}/chapters",
              params: { id: { type: "string" } },
              headers: {
                accept: "application/json",
                "accept-language": "es-ES,es;q=0.9",
                "user-agent": "ShouldNotOverrideGatewayUA/1.0",
              },
            },
          },
        },
        resources: {
          cover: {
            origins: ["https://cdn.example.com"],
            pathTemplates: ["/covers/{*path}"],
            contentTypes: ["image/webp", "image/jpeg"],
            imageReferer: "origin",
          },
          page: {
            origins: ["https://cdn.example.com"],
            pathTemplates: ["/pages/{*path}"],
            contentTypes: ["image/webp", "image/jpeg"],
          },
        },
      },
    },
  ]);

  const harness = await createHarness({
    policy,
    env: HIGH_LIMITS,
    handler: (url) => {
      if (url.includes("/api/")) return jsonResponse({ ok: true });
      if (url.includes("cdn.example.com")) {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("<html><body>ok</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  });

  // 1. HTML operation gets browser UA + HTML Accept + Accept-Language
  const htmlRes = await harness.gateway.handle(
    targetRequest(
      "https://shop.example.com/search?q=hero",
      harness.token,
      {},
      { providerId: "webshop", version: "1.0.0", operation: "search" },
    ),
  );
  assert.equal(htmlRes.status, 200);
  const [htmlCall] = upstreamCalls(harness.calls, "shop.example.com");
  assert.equal(htmlCall.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.equal(htmlCall.headers.get("accept"), WEB_TRAFFIC_ACCEPT.html);
  assert.equal(htmlCall.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);
  assert.equal(htmlCall.headers.get("referer"), null);

  // 2. JSON operation without declared headers gets JSON Accept + Accept-Language
  const jsonRes = await harness.gateway.handle(
    targetRequest(
      "https://shop.example.com/api/title/123",
      harness.token,
      {},
      { providerId: "webshop", version: "1.0.0", operation: "detail" },
    ),
  );
  assert.equal(jsonRes.status, 200);
  const [, jsonCall] = upstreamCalls(harness.calls, "shop.example.com");
  assert.equal(jsonCall.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.equal(jsonCall.headers.get("accept"), WEB_TRAFFIC_ACCEPT.json);
  assert.equal(jsonCall.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);

  // 3. Reviewed policy request.headers override Accept & Accept-Language, but never User-Agent
  const chaptersRes = await harness.gateway.handle(
    targetRequest(
      "https://shop.example.com/api/title/123/chapters",
      harness.token,
      {},
      { providerId: "webshop", version: "1.0.0", operation: "chapters" },
    ),
  );
  assert.equal(chaptersRes.status, 200);
  const [, , chaptersCall] = upstreamCalls(harness.calls, "shop.example.com");
  assert.equal(chaptersCall.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.equal(chaptersCall.headers.get("accept"), "application/json");
  assert.equal(chaptersCall.headers.get("accept-language"), "es-ES,es;q=0.9");

  // 4. Image resource with imageReferer: 'origin' sends clean image Accept + origin Referer
  const coverRes = await harness.gateway.handle(
    targetRequest(
      "https://cdn.example.com/covers/123/thumb.webp",
      harness.token,
      {},
      { providerId: "webshop", version: "1.0.0", operation: "cover" },
    ),
  );
  assert.equal(coverRes.status, 200);
  const [coverCall] = upstreamCalls(harness.calls, "cdn.example.com");
  assert.equal(coverCall.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.equal(coverCall.headers.get("accept"), WEB_TRAFFIC_ACCEPT.image);
  assert.equal(coverCall.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);
  assert.equal(coverCall.headers.get("referer"), "https://shop.example.com/");

  // 5. Image resource without imageReferer omits Referer while keeping image Accept
  const pageRes = await harness.gateway.handle(
    targetRequest(
      "https://cdn.example.com/pages/123/01.webp",
      harness.token,
      {},
      { providerId: "webshop", version: "1.0.0", operation: "page" },
    ),
  );
  assert.equal(pageRes.status, 200);
  const [, pageCall] = upstreamCalls(harness.calls, "cdn.example.com");
  assert.equal(pageCall.headers.get("user-agent"), WEB_TRAFFIC_USER_AGENT);
  assert.equal(pageCall.headers.get("accept"), WEB_TRAFFIC_ACCEPT.image);
  assert.equal(pageCall.headers.get("accept-language"), WEB_TRAFFIC_ACCEPT_LANGUAGE);
  assert.equal(pageCall.headers.get("referer"), null);
});
