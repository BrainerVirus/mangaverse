/**
 * Security and contract tests for reviewed POST recipe operations (#950).
 *
 * Proves that:
 * - POST operations compile and execute ONLY when explicitly declared in the
 *   signed policy document (empty body, form body, or JSON body);
 * - GET plans reject POST and bodies; POST plans reject GET, PUT, DELETE, PATCH,
 *   HEAD, undeclared/tampered/oversize bodies, mismatched content types,
 *   undeclared headers, legacy GET-tunneling, and untyped fallback;
 * - X-Requested-With and Content-Type are emitted strictly from the reviewed plan;
 * - POST redirects (301/302/303/307/308, same-host or cross-host) are refused;
 * - POST responses bypass edge/isolate caches completely (never calling Cache API).
 */
import assert from "node:assert/strict";
import test from "node:test";

import { compileReviewedDocument, matchRedirect, validatePlanIntent } from "../src/plan.ts";
import { createHarness, createPolicyArtifact, upstreamCalls } from "./harness.mjs";

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** Builds a POST /fetch form request to the gateway Worker. */
function postFetchRequest(token, fields, init = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const headers = new Headers(init.headers ?? {});
  if (token !== undefined && token !== null) {
    headers.set("authorization", `Bearer ${token}`);
  }
  return new Request("https://gateway.test/fetch", {
    method: "POST",
    headers,
    body: params,
  });
}

function madaraDocument(overrides = {}) {
  return {
    schemaVersion: 2,
    id: "mangasushi",
    version: "1.0.0",
    source: "https://mangasushi.org",
    domains: ["mangasushi.org", "cdn.mangasushi.org"],
    operations: {
      search: {
        response: "html",
        contentTypes: ["text/html"],
        request: {
          method: "GET",
          url: "https://mangasushi.org/?s={query}&post_type=wp-manga",
          params: { query: { type: "string" } },
        },
      },
      chapters: {
        response: "html",
        contentTypes: ["text/html"],
        request: {
          method: "POST",
          url: "https://mangasushi.org/manga/{mangaId}/ajax/chapters/",
          params: { mangaId: { type: "string", minLength: 1, maxLength: 120 } },
          headers: { "x-requested-with": "XMLHttpRequest" },
          body: { kind: "form", fields: { action: "manga_get_chapters" } },
        },
      },
    },
    resources: {
      cover: {
        origins: ["https://cdn.mangasushi.org"],
        pathTemplates: ["/{*path}"],
        contentTypes: ["image/*"],
      },
    },
    redirects: [
      {
        from: "mangasushi.org",
        to: "https://cdn.mangasushi.org",
        pathTemplates: ["/{*path}"],
        contentTypes: ["text/html"],
      },
    ],
    ...overrides,
  };
}

test("plan compiler accepts reviewed POST (empty, form, JSON) and rejects unsafe shapes", () => {
  // Madara form POST with X-Requested-With compiles cleanly.
  const madara = compileReviewedDocument(madaraDocument());
  assert.equal(madara.ok, true);
  if (!madara.ok) return;
  const chapters = madara.value.operations.get("chapters");
  assert.equal(chapters?.method, "POST");
  assert.equal(chapters?.body?.kind, "form");
  assert.equal(chapters?.body?.contentType, "application/x-www-form-urlencoded");
  assert.equal(chapters?.declaredHeaders?.["x-requested-with"], "XMLHttpRequest");

  // Explicit empty-body POST (body omitted) compiles cleanly.
  const emptyPost = compileReviewedDocument(
    madaraDocument({
      operations: {
        chapters: {
          response: "html",
          contentTypes: ["text/html"],
          request: {
            method: "POST",
            url: "https://mangasushi.org/manga/{mangaId}/ajax/chapters/",
          },
        },
      },
    }),
  );
  assert.equal(emptyPost.ok, true);
  if (!emptyPost.ok) return;
  assert.equal(emptyPost.value.operations.get("chapters")?.method, "POST");
  assert.equal(emptyPost.value.operations.get("chapters")?.body, undefined);

  // Parameterized JSON POST compiles cleanly.
  const jsonPost = compileReviewedDocument(
    madaraDocument({
      operations: {
        chapters: {
          response: "json",
          contentTypes: ["application/json"],
          request: {
            method: "POST",
            url: "https://mangasushi.org/api/chapters",
            params: {
              slug: { type: "string", minLength: 1, maxLength: 64 },
              page: { type: "integer", min: 1, max: 100 },
            },
            body: {
              kind: "json",
              fields: {
                slug: { param: "slug" },
                page: { param: "page" },
                order: "asc",
                published: true,
              },
            },
          },
        },
      },
    }),
  );
  assert.equal(jsonPost.ok, true);

  // Rejects unsupported methods (HEAD, PUT, DELETE, PATCH).
  for (const method of ["HEAD", "PUT", "DELETE", "PATCH"]) {
    const res = compileReviewedDocument(
      madaraDocument({
        operations: {
          search: {
            response: "html",
            request: { method, url: "https://mangasushi.org/search" },
          },
        },
      }),
    );
    assert.equal(res.ok, false, method);
  }

  // Rejects body on GET.
  const bodyOnGet = compileReviewedDocument(
    madaraDocument({
      operations: {
        search: {
          response: "html",
          request: {
            method: "GET",
            url: "https://mangasushi.org/search",
            body: { kind: "form", fields: { a: "1" } },
          },
        },
      },
    }),
  );
  assert.equal(bodyOnGet.ok, false);

  // Rejects GraphQL and unknown body kinds on gateway.
  for (const body of [
    { kind: "graphql", operationName: "Q", document: "query Q { a }" },
    { kind: "raw", fields: {} },
    { kind: "form", fields: {}, extra: true },
    { kind: "form", fields: { bad: { param: "undeclared" } } },
    { kind: "json", fields: JSON.parse('{"__proto__":"x"}') },
    { kind: "json", fields: { constructor: "x" } },
    { kind: "json", fields: { "bad key": "x" } },
    { kind: "json", fields: { huge: "x".repeat(1025) } },
    {
      kind: "form",
      fields: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, "v"])),
    },
  ]) {
    const res = compileReviewedDocument(
      madaraDocument({
        operations: {
          chapters: {
            response: "html",
            request: {
              method: "POST",
              url: "https://mangasushi.org/api/chapters",
              body,
            },
          },
        },
      }),
    );
    assert.equal(res.ok, false, JSON.stringify(body));
  }

  // Rejects non-XMLHttpRequest X-Requested-With and host-owned headers.
  for (const headers of [
    { "x-requested-with": "OtherClient" },
    { "content-type": "text/plain" },
    { cookie: "a=1" },
    { authorization: "Bearer x" },
    { origin: "https://mangasushi.org" },
    { referer: "https://mangasushi.org/" },
  ]) {
    const res = compileReviewedDocument(
      madaraDocument({
        operations: {
          chapters: {
            response: "html",
            request: {
              method: "POST",
              url: "https://mangasushi.org/manga/{mangaId}/ajax/chapters/",
              headers,
            },
          },
        },
      }),
    );
    assert.equal(res.ok, false, JSON.stringify(headers));
  }
});

test("Madara POST /manga/{slug}/ajax/chapters/ executes with plan-derived Content-Type and X-Requested-With", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "mangasushi",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: madaraDocument(),
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () => htmlResponse('<li class="wp-manga-chapter"><a href="/ch-1/">Ch 1</a></li>'),
  });

  const response = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
      body: "action=manga_get_chapters",
      contentType: "application/x-www-form-urlencoded",
    }),
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /wp-manga-chapter/);
  const calls = upstreamCalls(harness.calls, "mangasushi.org");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body, "action=manga_get_chapters");
  assert.equal(calls[0].headers.get("content-type"), "application/x-www-form-urlencoded");
  assert.equal(calls[0].headers.get("x-requested-with"), "XMLHttpRequest");
});

test("empty-body POST omits Content-Type and X-Requested-With when undeclared, and rejects any body", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "mangasushi",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: madaraDocument({
        operations: {
          chapters: {
            response: "html",
            contentTypes: ["text/html"],
            request: {
              method: "POST",
              url: "https://mangasushi.org/manga/{mangaId}/ajax/chapters/",
            },
          },
        },
      }),
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () => htmlResponse("<ul><li>Ch 1</li></ul>"),
  });

  const okRes = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
    }),
  );
  assert.equal(okRes.status, 200);
  const [call] = upstreamCalls(harness.calls, "mangasushi.org");
  assert.equal(call.method, "POST");
  assert.equal(call.body, undefined);
  assert.equal(call.headers.get("content-type"), null);
  assert.equal(call.headers.get("x-requested-with"), null);

  // Non-empty body on empty-body POST plan is denied.
  const injectedBody = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
      body: "evil=1",
    }),
  );
  assert.equal(injectedBody.status, 403);
  assert.deepEqual(await injectedBody.json(), { error: "plan_denied", constraint: "body" });

  // Undeclared contentType or X-Requested-With is denied.
  const injectedCt = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
      contentType: "application/x-www-form-urlencoded",
    }),
  );
  assert.equal(injectedCt.status, 403);
  assert.deepEqual(await injectedCt.json(), { error: "plan_denied", constraint: "body" });

  const injectedHeader = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo-leveling/ajax/chapters/",
      headers: JSON.stringify({ "x-requested-with": "XMLHttpRequest" }),
    }),
  );
  assert.equal(injectedHeader.status, 403);
  assert.deepEqual(await injectedHeader.json(), { error: "plan_denied", constraint: "header" });
  assert.equal(upstreamCalls(harness.calls, "mangasushi.org").length, 1);
});

test("JSON POST validates and canonicalizes declared fields and rejects tampered/oversize payloads", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "jsonshop",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "jsonshop",
        version: "1.0.0",
        domains: ["api.jsonshop.example"],
        operations: {
          chapters: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "POST",
              url: "https://api.jsonshop.example/v1/chapters",
              params: {
                slug: { type: "string", minLength: 1, maxLength: 32 },
                page: { type: "integer", min: 1, max: 10 },
                sort: { type: "string", enum: ["asc", "desc"] },
              },
              body: {
                kind: "json",
                fields: {
                  slug: { param: "slug" },
                  page: { param: "page" },
                  sort: { param: "sort" },
                  limit: 50,
                  safe: true,
                },
              },
            },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({ policy, handler: () => jsonResponse({ items: [] }) });

  // Valid JSON with reordered keys and whitespace is re-serialized canonically.
  const valid = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "jsonshop",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://api.jsonshop.example/v1/chapters",
      body: ' { "safe" : true , "limit" : 50 , "sort" : "asc" , "page" : 2 , "slug" : "one-piece" } ',
    }),
  );
  assert.equal(valid.status, 200);
  const [call] = upstreamCalls(harness.calls, "api.jsonshop.example");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.get("content-type"), "application/json");
  assert.equal(call.body, '{"slug":"one-piece","page":2,"sort":"asc","limit":50,"safe":true}');

  const badBodies = [
    undefined,
    "not json",
    "[]",
    "null",
    '{"slug":"one","page":1,"sort":"asc","limit":50}', // missing safe
    '{"slug":"one","page":1,"sort":"asc","limit":50,"safe":true,"extra":1}', // extra field
    '{"slug":"one","page":1,"sort":"asc","limit":99,"safe":true}', // altered literal
    '{"slug":"one","page":1,"sort":"asc","limit":50,"safe":false}', // altered literal
    '{"slug":"one","page":0,"sort":"asc","limit":50,"safe":true}', // below min
    '{"slug":"one","page":11,"sort":"asc","limit":50,"safe":true}', // above max
    '{"slug":"one","page":"1","sort":"asc","limit":50,"safe":true}', // wrong type
    '{"slug":"one","page":1,"sort":"random","limit":50,"safe":true}', // outside enum
    `{"slug":"${"a".repeat(33)}","page":1,"sort":"asc","limit":50,"safe":true}`, // over maxLength
    `{"slug":"${"a".repeat(17 * 1024)}","page":1,"sort":"asc","limit":50,"safe":true}`, // >16 KiB
  ];
  for (const body of badBodies) {
    const res = await harness.gateway.handle(
      postFetchRequest(harness.token, {
        provider: "jsonshop",
        version: "1.0.0",
        operation: "chapters",
        method: "POST",
        url: "https://api.jsonshop.example/v1/chapters",
        ...(body !== undefined ? { body } : {}),
      }),
    );
    assert.equal(res.status, 403, String(body));
    assert.deepEqual(await res.json(), { error: "plan_denied", constraint: "body" });
  }
  assert.equal(upstreamCalls(harness.calls, "api.jsonshop.example").length, 1);
});

test("fail-closed method, body, header, envelope size, legacy GET-tunnel, and untyped fallback checks", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "mangasushi",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: madaraDocument(),
    },
  ]);
  const harness = await createHarness({ policy, handler: () => htmlResponse("<p>ok</p>") });

  // 1. POST to a GET plan -> 403 plan_denied (method).
  const postToGet = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "search",
      method: "POST",
      url: "https://mangasushi.org/?s=one&post_type=wp-manga",
      body: "a=1",
    }),
  );
  assert.equal(postToGet.status, 403);
  assert.deepEqual(await postToGet.json(), { error: "plan_denied", constraint: "method" });

  // 2. GET (explicit or omitted) to a POST plan -> 403 plan_denied (method).
  for (const method of [undefined, "GET"]) {
    const getToPost = await harness.gateway.handle(
      postFetchRequest(harness.token, {
        provider: "mangasushi",
        version: "1.0.0",
        operation: "chapters",
        ...(method !== undefined ? { method } : {}),
        url: "https://mangasushi.org/manga/solo/ajax/chapters/",
      }),
    );
    assert.equal(getToPost.status, 403);
    assert.deepEqual(await getToPost.json(), { error: "plan_denied", constraint: "method" });
  }

  // 3. PUT/DELETE/PATCH/HEAD in form field -> 403 plan_denied (method).
  for (const method of ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) {
    const badMethod = await harness.gateway.handle(
      postFetchRequest(harness.token, {
        provider: "mangasushi",
        version: "1.0.0",
        operation: "chapters",
        method,
        url: "https://mangasushi.org/manga/solo/ajax/chapters/",
      }),
    );
    assert.equal(badMethod.status, 403, method);
    assert.deepEqual(await badMethod.json(), { error: "plan_denied", constraint: "method" });
  }

  // 4. Body or contentType on a GET plan -> 403 plan_denied (body).
  const bodyOnGet = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "search",
      method: "GET",
      url: "https://mangasushi.org/?s=one&post_type=wp-manga",
      body: "a=1",
    }),
  );
  assert.equal(bodyOnGet.status, 403);
  assert.deepEqual(await bodyOnGet.json(), { error: "plan_denied", constraint: "body" });

  // 5. Mismatched contentType (form field and headers param) -> 403 plan_denied.
  const wrongCtParam = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo/ajax/chapters/",
      body: "action=manga_get_chapters",
      contentType: "application/json",
    }),
  );
  assert.equal(wrongCtParam.status, 403);
  assert.deepEqual(await wrongCtParam.json(), { error: "plan_denied", constraint: "body" });

  const wrongCtHeader = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://mangasushi.org/manga/solo/ajax/chapters/",
      body: "action=manga_get_chapters",
      headers: JSON.stringify({ "content-type": "text/plain" }),
    }),
  );
  assert.equal(wrongCtHeader.status, 403);
  assert.deepEqual(await wrongCtHeader.json(), { error: "plan_denied", constraint: "header" });

  // 6. Form body tampering (extra, missing, duplicate, wrong literal) -> 403 plan_denied (body).
  for (const body of [
    "action=manga_get_chapters&extra=1",
    "",
    "action=manga_get_chapters&action=manga_get_chapters",
    "action=delete_site",
  ]) {
    const tampered = await harness.gateway.handle(
      postFetchRequest(harness.token, {
        provider: "mangasushi",
        version: "1.0.0",
        operation: "chapters",
        method: "POST",
        url: "https://mangasushi.org/manga/solo/ajax/chapters/",
        body,
      }),
    );
    assert.equal(tampered.status, 403, body);
    assert.deepEqual(await tampered.json(), { error: "plan_denied", constraint: "body" });
  }

  // 7. Legacy GET /fetch cannot tunnel POST method or body.
  const legacyPost = await harness.gateway.handle(
    new Request(
      `https://gateway.test/fetch?provider=mangasushi&version=1.0.0&operation=chapters&method=POST&url=${encodeURIComponent(
        "https://mangasushi.org/manga/solo/ajax/chapters/",
      )}`,
      { headers: { authorization: `Bearer ${harness.token}` } },
    ),
  );
  assert.equal(legacyPost.status, 403);
  assert.deepEqual(await legacyPost.json(), { error: "plan_denied", constraint: "method" });

  const legacyBody = await harness.gateway.handle(
    new Request(
      `https://gateway.test/fetch?provider=mangasushi&version=1.0.0&operation=search&body=x&url=${encodeURIComponent(
        "https://mangasushi.org/?s=one&post_type=wp-manga",
      )}`,
      { headers: { authorization: `Bearer ${harness.token}` } },
    ),
  );
  assert.equal(legacyBody.status, 403);
  assert.deepEqual(await legacyBody.json(), { error: "plan_denied", constraint: "body" });

  // 8. Untyped POST (no operation name) is denied even if URL matches a POST operation.
  const untypedPost = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "mangasushi",
      version: "1.0.0",
      method: "POST",
      url: "https://mangasushi.org/manga/solo/ajax/chapters/",
      body: "action=manga_get_chapters",
    }),
  );
  assert.equal(untypedPost.status, 403);
  assert.deepEqual(await untypedPost.json(), { error: "plan_denied", constraint: "method" });

  // 9. Oversize /fetch form envelope (>64 KiB) is denied fail-closed.
  const hugeEnvelope = await harness.gateway.handle(
    new Request("https://gateway.test/fetch", {
      method: "POST",
      headers: { authorization: `Bearer ${harness.token}` },
      body: `provider=mangasushi&operation=chapters&method=POST&url=${encodeURIComponent(
        "https://mangasushi.org/manga/solo/ajax/chapters/",
      )}&body=${"a".repeat(70 * 1024)}`,
    }),
  );
  assert.equal(hugeEnvelope.status, 403);
  assert.deepEqual(await hugeEnvelope.json(), { error: "plan_denied", constraint: "body" });

  // Zero upstream traffic was ever sent.
  assert.equal(upstreamCalls(harness.calls, "mangasushi.org").length, 0);
});

test("POST redirects (301/302/303/307/308, same-host or declared cross-host) are always refused", async () => {
  const doc = compileReviewedDocument(madaraDocument());
  assert.equal(doc.ok, true);
  if (!doc.ok) return;
  const chaptersPlan = doc.value.operations.get("chapters");
  assert.ok(chaptersPlan);
  // Direct unit check on matchRedirect.
  assert.deepEqual(
    matchRedirect(
      doc.value,
      chaptersPlan,
      "mangasushi.org",
      "https://cdn.mangasushi.org/redirected",
    ),
    { ok: false, reason: "post_redirect_refused" },
  );

  const policy = await createPolicyArtifact([
    {
      providerId: "mangasushi",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: madaraDocument(),
    },
  ]);

  for (const status of [301, 302, 303, 307, 308]) {
    for (const location of [
      "https://mangasushi.org/manga/solo/ajax/chapters/",
      "https://cdn.mangasushi.org/other",
      "https://evil.example/steal",
    ]) {
      const harness = await createHarness({
        policy,
        handler: () => new Response(null, { status, headers: { location } }),
      });
      const response = await harness.gateway.handle(
        postFetchRequest(harness.token, {
          provider: "mangasushi",
          version: "1.0.0",
          operation: "chapters",
          method: "POST",
          url: "https://mangasushi.org/manga/solo/ajax/chapters/",
          body: "action=manga_get_chapters",
        }),
      );
      assert.equal(response.status, 403, `${status} -> ${location}`);
      assert.deepEqual(await response.json(), { error: "redirect_not_allowed" });
      assert.equal(upstreamCalls(harness.calls, "mangasushi.org").length, 1);
      assert.equal(upstreamCalls(harness.calls, "cdn.mangasushi.org").length, 0);
      assert.equal(upstreamCalls(harness.calls, "evil.example").length, 0);
    }
  }
});

test("POST responses bypass edge/isolate caches completely and never call Cache API", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "jsonshop",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "jsonshop",
        version: "1.0.0",
        domains: ["api.jsonshop.example"],
        operations: {
          chapters: {
            response: "json",
            contentTypes: ["application/json"],
            request: {
              method: "POST",
              url: "https://api.jsonshop.example/chapters",
              params: { slug: { type: "string", minLength: 1, maxLength: 64 } },
              body: { kind: "json", fields: { slug: { param: "slug" } } },
            },
          },
        },
      },
    },
  ]);

  let cacheCalls = 0;
  const strictCacheApi = {
    async match() {
      cacheCalls += 1;
      throw new Error("Cache API match must never be called for POST");
    },
    async put() {
      cacheCalls += 1;
      throw new Error("Cache API put must never be called for POST");
    },
  };

  let seq = 0;
  const harness = await createHarness({
    policy,
    env: { METADATA_CACHE_TTL_MS: "300000" },
    cacheApi: strictCacheApi,
    handler: (_url, init) => {
      seq += 1;
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      return jsonResponse({ seq, slug: parsed.slug });
    },
  });

  const first = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "jsonshop",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://api.jsonshop.example/chapters",
      body: '{"slug":"series-a"}',
    }),
  );
  const second = await harness.gateway.handle(
    postFetchRequest(harness.token, {
      provider: "jsonshop",
      version: "1.0.0",
      operation: "chapters",
      method: "POST",
      url: "https://api.jsonshop.example/chapters",
      body: '{"slug":"series-b"}',
    }),
  );

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.equal(second.headers.get("cache-control"), "no-store");
  assert.deepEqual(await first.json(), { seq: 1, slug: "series-a" });
  assert.deepEqual(await second.json(), { seq: 2, slug: "series-b" });
  assert.equal(cacheCalls, 0);
  assert.equal(upstreamCalls(harness.calls, "api.jsonshop.example").length, 2);
});

test("multi-step operation with GET step 0 and POST step 1 forbids cross-step mixing", () => {
  const compiled = compileReviewedDocument({
    schemaVersion: 2,
    id: "stepped",
    version: "1.0.0",
    domains: ["api.stepped.example"],
    operations: {
      chapters: {
        response: "json",
        contentTypes: ["application/json"],
        steps: [
          {
            method: "GET",
            url: "https://api.stepped.example/manga/{mangaId}",
            params: { mangaId: { type: "string" } },
          },
          {
            method: "POST",
            url: "https://api.stepped.example/chapters",
            params: { token: { type: "string", minLength: 1, maxLength: 32 } },
            body: { kind: "json", fields: { token: { param: "token" } } },
          },
        ],
      },
    },
  });
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;
  const plan = compiled.value.operations.get("chapters");
  assert.ok(plan);

  assert.equal(
    validatePlanIntent(compiled.value, plan, {
      method: "GET",
      url: "https://api.stepped.example/manga/m1",
    }).ok,
    true,
  );
  assert.equal(
    validatePlanIntent(compiled.value, plan, {
      method: "POST",
      url: "https://api.stepped.example/chapters",
      body: '{"token":"abc"}',
    }).ok,
    true,
  );
  // Cross-step mix: POST to step 0's URL or GET to step 1's URL fails closed.
  assert.equal(
    validatePlanIntent(compiled.value, plan, {
      method: "POST",
      url: "https://api.stepped.example/manga/m1",
      body: '{"token":"abc"}',
    }).ok,
    false,
  );
  assert.equal(
    validatePlanIntent(compiled.value, plan, {
      method: "GET",
      url: "https://api.stepped.example/chapters",
    }).ok,
    false,
  );
});
