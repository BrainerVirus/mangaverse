/**
 * S14a plan compilation golden cases and policy digest binding.
 *
 * The gateway compiles the same per-operation shape S9 froze for the host from
 * a reviewed descriptor/recipe document: static/wildcard origin, path template,
 * query names and literal values, header subset, language mode/count, content
 * types, limits and redirect edges. Digests use the S9 canonical definition.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { canonicalDocumentText, documentDigest } from "../src/canonical.ts";
import {
  compileReviewedDocument,
  contentTypeAllowed,
  matchRedirect,
  validatePlanIntent,
} from "../src/plan.ts";
import { createPolicyRegistry } from "../src/policy-artifact.ts";
import policyArtifact from "../policy.json" with { type: "json" };
import { createMangaDexProvider } from "../../packages/extensions/dist/mangadex/provider.js";
import { MANGADEX_MANIFEST } from "../../packages/extensions/dist/mangadex/manifest.js";
import { createHarness, createPolicyArtifact, targetRequest, upstreamCalls } from "./harness.mjs";

function example(name) {
  return JSON.parse(
    readFileSync(
      new URL(
        `../../packages/extensions-sdk/src/recipe/examples/${name}.recipe.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
}

function compiled(document) {
  const result = compileReviewedDocument(document);
  assert.equal(result.ok, true, result.ok ? "" : `${result.error.path}: ${result.error.message}`);
  return result.value;
}

function intent(url, headers) {
  return {
    url,
    method: "GET",
    ...(headers !== undefined ? { headers } : {}),
  };
}

test("the gateway digest matches the S9 golden digest definition", async () => {
  const document = example("mangadex");
  assert.equal(
    await documentDigest(document),
    "ff77a419f2788e2c021eeb07d2a9c57a51ff9545a734b36def31d11e7a22020e",
  );
  const reordered = Object.fromEntries(Object.entries(document).reverse());
  assert.equal(canonicalDocumentText(reordered), canonicalDocumentText(document));
});

test("the committed policy compiles, verifies every digest and keeps official families enabled", async () => {
  const signedEntries = policyArtifact.entries.filter((item) => item.signature !== undefined);
  const registry = createPolicyRegistry({ ...policyArtifact, entries: signedEntries });
  const summary = await registry.summary();
  assert.equal(summary.failures, 0);
  assert.equal(summary.minimumClientVersion, 2);
  assert.equal(summary.entries.length, 5);
  assert.deepEqual(
    summary.entries.map((item) => item.providerId),
    ["mangadex", "manhwaus", "asurascans", "apollcomics", "mangagoku"],
  );
  const [entry] = summary.entries;
  assert.equal(entry.providerId, "mangadex");
  assert.equal(entry.version, "0.1.3");
  const manifestSource = readFileSync(
    new URL("../../packages/extensions/src/mangadex/manifest.ts", import.meta.url),
    "utf8",
  );
  assert.equal(
    /version:\s*'([^']+)'/.exec(manifestSource)?.[1],
    entry.version,
    "the reviewed gateway entry version matches the bundled manifest version the app sends",
  );
  assert.equal(entry.enabled, true);
  assert.deepEqual(entry.operations, ["search", "detail", "chapters", "pages"]);
  assert.deepEqual(entry.resources, ["cover", "page"]);
  for (let index = 0; index < signedEntries.length; index += 1) {
    assert.equal(
      await documentDigest(signedEntries[index].document),
      summary.entries[index].digest,
    );
    assert.equal(summary.entries[index].enabled, true);
  }

  // Every committed entry — both pre-signed fallback entries and unsigned CI-draft entries
  // signed on merge by gateway-policy.yml (`publish-stable`) — must have an exact canonical
  // digest, unique (providerId, revision), and compile cleanly with the Worker's plan compiler.
  const seenRevisions = new Set();
  for (const policyEntry of policyArtifact.entries) {
    const revKey = `${policyEntry.providerId}/${policyEntry.revision}`;
    assert.equal(seenRevisions.has(revKey), false, `duplicate revision: ${revKey}`);
    seenRevisions.add(revKey);
    assert.equal(
      await documentDigest(policyEntry.document),
      policyEntry.digest,
      `${policyEntry.providerId}@${policyEntry.version} digest mismatch`,
    );
    const compiledEntry = compileReviewedDocument(policyEntry.document);
    assert.equal(
      compiledEntry.ok,
      true,
      compiledEntry.ok
        ? ""
        : `${policyEntry.providerId}@${policyEntry.version}: ${compiledEntry.error.path}: ${compiledEntry.error.message}`,
    );
    assert.equal(compiledEntry.value.providerId, policyEntry.providerId);
    assert.equal(compiledEntry.value.version, policyEntry.version);
    assert.equal(policyEntry.enabled, true);
  }
});

test("a tampered reviewed document fails digest verification closed", async () => {
  const entry = policyArtifact.entries[0];
  const tampered = await createPolicyArtifact([
    {
      ...entry,
      digest: entry.digest,
      document: {
        ...entry.document,
        domains: [...entry.document.domains, "evil.example.com"],
      },
    },
  ]);
  // createPolicyArtifact keeps an explicit digest, so this simulates editing the
  // descriptor without the owner re-reviewing its digest.
  const registry = createPolicyRegistry(tampered);
  const evaluation = await registry.evaluate({
    providerId: "mangadex",
    version: "0.1.3",
    digest: undefined,
    operation: "search",
    intent: intent("https://api.mangadex.org/manga?limit=1"),
    nowMs: Date.now(),
  });
  assert.equal(evaluation.ok, false);
  assert.equal(evaluation.status, 503);
  assert.equal(evaluation.error, "plan_verification_failed");
  const summary = await registry.summary();
  assert.equal(summary.entries.length, 0);
  assert.ok(summary.failures > 0);
});

test("a policy artifact with an unknown version or shape fails closed", async () => {
  for (const artifact of [
    { policyVersion: 2, minimumClientVersion: 2, entries: [] },
    { policyVersion: 1, entries: [] },
    null,
  ]) {
    const registry = createPolicyRegistry(artifact);
    const evaluation = await registry.evaluate({
      providerId: "mangadex",
      version: undefined,
      digest: undefined,
      operation: "search",
      intent: intent("https://api.mangadex.org/manga"),
      nowMs: Date.now(),
    });
    assert.equal(evaluation.ok, false);
    assert.equal(evaluation.status, 503);
    assert.equal(evaluation.error, "policy_unavailable");
  }
});

test("a forged digest is refused typed and an unknown provider/version is plan_not_found", async () => {
  const registry = createPolicyRegistry(policyArtifact);
  const forged = await registry.evaluate({
    providerId: "mangadex",
    version: "0.1.3",
    digest: "f".repeat(64),
    operation: "search",
    intent: intent("https://api.mangadex.org/manga?limit=1"),
    nowMs: Date.now(),
  });
  assert.equal(forged.ok, false);
  assert.equal(forged.status, 403);
  assert.equal(forged.error, "plan_mismatch");

  const unknownVersion = await registry.evaluate({
    providerId: "mangadex",
    version: "9.9.9",
    digest: undefined,
    operation: "search",
    intent: intent("https://api.mangadex.org/manga?limit=1"),
    nowMs: Date.now(),
  });
  assert.equal(unknownVersion.ok, false);
  assert.equal(unknownVersion.error, "plan_not_found");

  const unknownProvider = await registry.evaluate({
    providerId: "comick-recipe",
    version: undefined,
    digest: undefined,
    operation: undefined,
    intent: intent("https://api.comick.dev/v1.0/search"),
    nowMs: Date.now(),
  });
  assert.equal(unknownProvider.ok, false);
  assert.equal(unknownProvider.error, "plan_not_found");
});

test("a v2 browse recipe compiles browseLatest/browsePopular plans and enforces their grants", () => {
  const recipe = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/extensions-sdk/src/recipe/fixtures/browse/recipe.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const document = compiled(recipe);
  const latest = document.operations.get("browseLatest");
  const popular = document.operations.get("browsePopular");
  assert.ok(latest);
  assert.ok(popular);
  assert.deepEqual(latest.language, {
    mode: "repeated",
    queryParam: "lang",
    min: 1,
    max: 16,
  });
  assert.ok(
    validatePlanIntent(
      document,
      latest,
      intent("https://api.example.com/titles?page=1&limit=20&sort=latest&lang=en&lang=es"),
    ).ok,
  );
  const wrongSort = validatePlanIntent(
    document,
    latest,
    intent("https://api.example.com/titles?page=1&limit=20&sort=popular"),
  );
  assert.equal(wrongSort.ok, false);
  assert.equal(wrongSort.constraint, "query");
  assert.ok(
    validatePlanIntent(
      document,
      popular,
      intent("https://api.example.com/titles?page=1&limit=20&sort=popular"),
    ).ok,
  );
  const missingLanguage = validatePlanIntent(
    document,
    latest,
    intent("https://api.example.com/titles?page=1&limit=20&sort=latest"),
  );
  assert.equal(missingLanguage.ok, false);
  assert.equal(missingLanguage.constraint, "language");
  const post = validatePlanIntent(document, latest, {
    ...intent("https://api.example.com/titles?page=1&limit=20&sort=latest&lang=en"),
    method: "POST",
  });
  assert.equal(post.ok, false);
  assert.equal(post.constraint, "method");
});

test("the migrated v2 MangaDex recipe compiles with its origin, path, query, language and literal grants", () => {
  const document = compiled(example("mangadex"));
  const search = document.operations.get("search");
  assert.ok(search);
  assert.deepEqual(search.origins, ["https://api.mangadex.org"]);
  assert.deepEqual(search.paths, ["/manga"]);
  assert.deepEqual(search.language, {
    mode: "repeated",
    queryParam: "availableTranslatedLanguage[]",
    min: 1,
    max: 16,
  });
  assert.ok(search.query.get("limit")?.dynamic);
  assert.deepEqual(search.query.get("includes[]")?.literalValues, ["cover_art"]);
  assert.deepEqual(search.query.get("contentRating[]")?.literalValues, ["safe", "suggestive"]);
  assert.ok(
    validatePlanIntent(
      document,
      search,
      intent(
        "https://api.mangadex.org/manga?limit=24&offset=0&title=one&includes[]=cover_art&contentRating[]=safe&availableTranslatedLanguage[]=en",
      ),
    ).ok,
  );
  const undeclaredQuery = validatePlanIntent(
    document,
    search,
    intent(
      "https://api.mangadex.org/manga?limit=24&order[chapter]=asc&availableTranslatedLanguage[]=en",
    ),
  );
  assert.equal(undeclaredQuery.ok, false);
  assert.equal(undeclaredQuery.constraint, "query");
  const changedLiteral = validatePlanIntent(
    document,
    search,
    intent(
      "https://api.mangadex.org/manga?contentRating[]=erotica&availableTranslatedLanguage[]=en",
    ),
  );
  assert.equal(changedLiteral.ok, false);
  assert.equal(changedLiteral.constraint, "query");
});

test("every migrated v2 MangaDex operation validates inside its compiled gateway plan", () => {
  const recipe = example("mangadex");
  const document = compiled(recipe);
  const cases = [
    [
      "search",
      "https://api.mangadex.org/manga?limit=20&offset=0&title=&includes[]=cover_art&contentRating[]=safe&contentRating[]=suggestive&availableTranslatedLanguage[]=en",
    ],
    [
      "detail",
      "https://api.mangadex.org/manga/manga-1?includes[]=cover_art&includes[]=author&includes[]=artist",
    ],
    [
      "chapters",
      "https://api.mangadex.org/manga/manga-1/feed?limit=100&offset=0&order[chapter]=asc",
    ],
    ["pages", "https://api.mangadex.org/at-home/server/chapter-1"],
  ];
  for (const [operation, url] of cases) {
    const plan = document.operations.get(operation);
    assert.ok(plan, operation);
    assert.equal(validatePlanIntent(document, plan, intent(url)).ok, true, `${operation}: ${url}`);
  }
  assert.deepEqual(
    recipe.capabilities.slice().sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    Object.keys(recipe.operations).sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );
});

test("v2 language modes enforce one/repeated counts and full-feed is chapters-only", () => {
  const base = {
    schemaVersion: 2,
    id: "language-fixture",
    version: "2.0.0",
    domains: ["api.example.com"],
    operations: {
      search: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/search?q={query}" },
        language: { mode: "one", queryParam: "language" },
      },
      chapters: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/feed/{mangaId}" },
        language: { mode: "full-feed", localFilter: "chapter-language" },
      },
    },
  };
  const document = compiled(base);
  const search = document.operations.get("search");
  assert.ok(search);
  assert.ok(
    validatePlanIntent(document, search, intent("https://api.example.com/search?q=one&language=en"))
      .ok,
  );
  for (const [url, constraint] of [
    ["https://api.example.com/search?q=one", "language"],
    ["https://api.example.com/search?q=one&language=en&language=es", "language"],
    ["https://api.example.com/search?q=one&language=not%20a%20code", "language"],
  ]) {
    const denial = validatePlanIntent(document, search, intent(url));
    assert.equal(denial.ok, false, url);
    assert.equal(denial.constraint, constraint, url);
  }

  const repeatedDoc = compiled({
    ...base,
    operations: {
      chapters: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/feed/{mangaId}" },
        language: { mode: "repeated", queryParam: "translatedLanguage[]" },
      },
    },
  });
  const repeated = repeatedDoc.operations.get("chapters");
  assert.ok(repeated);
  assert.ok(
    validatePlanIntent(
      repeatedDoc,
      repeated,
      intent("https://api.example.com/feed/m1?translatedLanguage[]=en&translatedLanguage[]=es-419"),
    ).ok,
  );
  const none = validatePlanIntent(repeatedDoc, repeated, intent("https://api.example.com/feed/m1"));
  assert.equal(none.ok, false);
  assert.equal(none.constraint, "language");
  const tooMany = new URL("https://api.example.com/feed/m1");
  for (let index = 0; index < 17; index += 1)
    tooMany.searchParams.append("translatedLanguage[]", "en");
  const repeatedTooMany = validatePlanIntent(repeatedDoc, repeated, intent(tooMany.toString()));
  assert.equal(repeatedTooMany.ok, false);
  assert.equal(repeatedTooMany.constraint, "query");

  const nonChapterFullFeed = compileReviewedDocument({
    ...base,
    operations: {
      search: {
        ...base.operations.search,
        language: { mode: "full-feed", localFilter: "chapter-language" },
      },
    },
  });
  assert.equal(nonChapterFullFeed.ok, false);
  assert.equal(nonChapterFullFeed.error.code, "invalid_language");

  const collision = compileReviewedDocument({
    ...base,
    operations: {
      search: {
        ...base.operations.search,
        language: { mode: "repeated", queryParam: "q" },
      },
    },
  });
  assert.equal(collision.ok, false);
  assert.equal(collision.error.code, "invalid_language");
});

test("header subset is compiled from the reviewed document and never widened by the caller", () => {
  const document = compiled({
    schemaVersion: 2,
    id: "header-fixture",
    version: "1.0.0",
    domains: ["api.example.com"],
    operations: {
      search: {
        response: "json",
        request: {
          method: "GET",
          url: "https://api.example.com/search?q={query}",
          headers: { accept: "application/json" },
        },
      },
    },
  });
  const plan = document.operations.get("search");
  assert.ok(plan);
  assert.deepEqual(plan.headers, ["accept"]);
  assert.ok(
    validatePlanIntent(
      document,
      plan,
      intent("https://api.example.com/search?q=one", { accept: "application/json" }),
    ).ok,
  );
  for (const headers of [
    { authorization: "Bearer secret" },
    { cookie: "a=b" },
    { accept: "application/json", "x-custom": "1" },
    { accept: "application/json\r\nX-Injected: 1" },
  ]) {
    const denial = validatePlanIntent(
      document,
      plan,
      intent("https://api.example.com/search?q=one", headers),
    );
    assert.equal(denial.ok, false, JSON.stringify(headers));
    assert.equal(denial.constraint, "header");
  }
});

test("compiled resources constrain wildcard hosts, path templates, query and content type", () => {
  const document = compiled(policyArtifact.entries[0].document);
  const page = document.resources.get("page");
  assert.ok(page);
  assert.deepEqual(page.origins, ["https://uploads.mangadex.org", "https://*.mangadex.network"]);
  assert.ok(
    validatePlanIntent(document, page, intent("https://uploads.mangadex.org/data-saver/abc/1.jpg"))
      .ok,
  );
  assert.ok(
    validatePlanIntent(document, page, intent("https://cdn.mangadex.network/data/abc/1.jpg")).ok,
  );
  for (const [url, constraint] of [
    ["https://mangadex.network/data/abc/1.jpg", "origin"],
    ["https://uploads.mangadex.org/data-saver/abc", "path"],
    ["https://uploads.mangadex.org/data-saver/abc/1.jpg?x=1", "query"],
    ["https://uploads.mangadex.org/data-saver/../secret", "path"],
  ]) {
    const denial = validatePlanIntent(document, page, intent(url));
    assert.equal(denial.ok, false, url);
    assert.equal(denial.constraint, constraint, url);
  }
  assert.equal(contentTypeAllowed(page.contentTypes, "image/jpeg; charset=binary"), true);
  assert.equal(contentTypeAllowed(page.contentTypes, "text/html"), false);
  assert.equal(contentTypeAllowed(page.contentTypes, null), false);
});

test("redirect edges must match the reviewed graph, path and content type", () => {
  const document = compiled(policyArtifact.entries[0].document);
  const search = document.operations.get("search");
  assert.ok(search);
  const allowed = matchRedirect(
    document,
    search,
    "api.mangadex.org",
    "https://uploads.mangadex.org/data-saver/abc/1.jpg",
  );
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.contentTypes, ["image/*"]);
  const offGraph = matchRedirect(
    document,
    search,
    "api.mangadex.org",
    "https://evil.example.com/data/abc/1.jpg",
  );
  assert.equal(offGraph.ok, false);
  const wrongPath = matchRedirect(
    document,
    search,
    "api.mangadex.org",
    "https://uploads.mangadex.org/manga/secret",
  );
  assert.equal(wrongPath.ok, false);
  const queryRedirect = matchRedirect(
    document,
    search,
    "api.mangadex.org",
    "https://uploads.mangadex.org/data/abc/1.jpg?token=1",
  );
  assert.equal(queryRedirect.ok, false);
});

test("a typed operation selects its reviewed plan directly and never falls back to URL inference", async () => {
  const sharedPlan = {
    response: "json",
    contentTypes: ["application/json"],
    request: { method: "GET", url: "https://api.example.com/shared/{id}" },
  };
  const policy = await createPolicyArtifact([
    {
      providerId: "infer",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "infer",
        version: "1.0.0",
        domains: ["api.example.com"],
        operations: { search: sharedPlan, detail: sharedPlan },
      },
    },
  ]);
  const registry = createPolicyRegistry(policy);
  const search = await registry.evaluate({
    providerId: "infer",
    version: "1.0.0",
    digest: undefined,
    operation: "search",
    intent: intent("https://api.example.com/shared/m1"),
    nowMs: Date.now(),
  });
  assert.equal(search.ok, true);
  assert.equal(search.plan.name, "search");
  const detail = await registry.evaluate({
    providerId: "infer",
    version: "1.0.0",
    digest: undefined,
    operation: "detail",
    intent: intent("https://api.example.com/shared/m1"),
    nowMs: Date.now(),
  });
  assert.equal(detail.ok, true);
  assert.equal(detail.plan.name, "detail");
});

test("a typed operation whose URL validates only under another plan is a typed refusal, never widened", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "mismatch",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "mismatch",
        version: "1.0.0",
        domains: ["api.example.com"],
        operations: {
          search: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://api.example.com/search" },
          },
          detail: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://api.example.com/manga/{id}" },
          },
        },
      },
    },
  ]);
  const registry = createPolicyRegistry(policy);
  const typed = await registry.evaluate({
    providerId: "mismatch",
    version: "1.0.0",
    digest: undefined,
    operation: "search",
    intent: intent("https://api.example.com/manga/m1"),
    nowMs: Date.now(),
  });
  assert.equal(typed.ok, false);
  assert.equal(typed.error, "plan_denied");
  assert.equal(typed.constraint, "path");
  // The same target validates only through untyped legacy inference, which
  // typed callers must never reach.
  const inferred = await registry.evaluate({
    providerId: "mismatch",
    version: "1.0.0",
    digest: undefined,
    operation: undefined,
    intent: intent("https://api.example.com/manga/m1"),
    nowMs: Date.now(),
  });
  assert.equal(inferred.ok, true);
  assert.equal(inferred.plan.name, "detail");
});

test("untyped legacy inference is deterministic first-validate in declared order and fails closed on no match", async () => {
  async function registryWithOrder(order) {
    const plan = {
      response: "json",
      contentTypes: ["application/json"],
      request: { method: "GET", url: "https://api.example.com/shared/{id}" },
    };
    const operations = {};
    for (const name of order) operations[name] = plan;
    const policy = await createPolicyArtifact([
      {
        providerId: "legacy-infer",
        version: "1.0.0",
        revision: 1,
        enabled: true,
        document: {
          schemaVersion: 2,
          id: "legacy-infer",
          version: "1.0.0",
          domains: ["api.example.com"],
          operations,
        },
      },
    ]);
    return createPolicyRegistry(policy);
  }
  for (const [order, expected] of [
    [["search", "detail"], "search"],
    [["detail", "search"], "detail"],
  ]) {
    const registry = await registryWithOrder(order);
    const result = await registry.evaluate({
      providerId: "legacy-infer",
      version: "1.0.0",
      digest: undefined,
      operation: undefined,
      intent: intent("https://api.example.com/shared/m1"),
      nowMs: Date.now(),
    });
    assert.equal(result.ok, true);
    assert.equal(result.plan.name, expected);
  }
  const registry = await registryWithOrder(["search"]);
  const noMatch = await registry.evaluate({
    providerId: "legacy-infer",
    version: "1.0.0",
    digest: undefined,
    operation: undefined,
    intent: intent("https://api.example.com/elsewhere/m1"),
    nowMs: Date.now(),
  });
  assert.equal(noMatch.ok, false);
  assert.equal(noMatch.error, "plan_denied");
  assert.equal(noMatch.constraint, "path");
});

test("compile rejects unsafe templates, ports, fragments and unknown operations", () => {
  const base = {
    schemaVersion: 2,
    id: "bad-fixture",
    version: "1.0.0",
    domains: ["api.example.com"],
    operations: {
      search: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/search?q={query}" },
      },
    },
  };
  for (const url of [
    "http://api.example.com/search?q={query}",
    "https://api.example.com:8443/search?q={query}",
    "https://{host}/search?q={query}",
    "https://api.example.com/search?q={query}#frag",
    "https://api.example.com/search?q={query}&{name}=1",
  ]) {
    const result = compileReviewedDocument({
      ...base,
      operations: {
        search: { ...base.operations.search, request: { method: "GET", url } },
      },
    });
    assert.equal(result.ok, false, url);
  }
  for (const method of ["PUT", "DELETE", "PATCH", "HEAD"]) {
    const disallowed = compileReviewedDocument({
      ...base,
      operations: {
        search: {
          ...base.operations.search,
          request: { method, url: "https://api.example.com/search" },
        },
      },
    });
    assert.equal(disallowed.ok, false, method);
  }
  const unknownOperation = compileReviewedDocument({
    ...base,
    operations: { login: base.operations.search },
  });
  assert.equal(unknownOperation.ok, false);
});

/** The reviewed MangaDex document, with the scores request as another step of `search`. */
function mangaDexWithScores() {
  const document = structuredClone(
    policyArtifact.entries.find((entry) => entry.providerId === "mangadex").document,
  );
  const { request, steps, ...search } = document.operations.search;
  const scores = {
    method: "GET",
    url: "https://api.mangadex.org/statistics/manga?manga[]={mangaId}",
    params: { mangaId: { type: "string" } },
  };
  const others = (steps ?? [request]).filter((step) => !step.url.includes("/statistics/manga"));
  document.operations.search = { ...search, steps: [...others, scores] };
  return document;
}

test("the client's own request for the scores of 80 titles reaches MangaDex", async () => {
  let url;
  const provider = createMangaDexProvider({
    gateway: true,
    fetchImpl: async (input) => {
      url = new URL(input instanceof Request ? input.url : input).href;
      return Response.json({ statistics: {} });
    },
  });
  const ids = Array.from(
    { length: 80 },
    (_, index) => `e2e0${String(index).padStart(4, "0")}-0000-4000-8000-000000000000`,
  );
  await provider.getCommunityNumbers({ manifest: MANGADEX_MANIFEST, providerId: "mangadex" }, ids);
  assert.equal(new URL(url).searchParams.getAll("manga[]").length, 80);

  const policy = await createPolicyArtifact([
    {
      providerId: "mangadex",
      version: MANGADEX_MANIFEST.version,
      revision: 2,
      enabled: true,
      document: mangaDexWithScores(),
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () => Response.json({ statistics: {} }),
  });
  const response = await harness.gateway.handle(targetRequest(url, harness.token));
  assert.equal(response.status, 200);
  const calls = upstreamCalls(harness.calls, "api.mangadex.org");
  assert.deepEqual(
    calls.map((call) => call.url),
    [url],
  );
});

test("a repeated parameter holds 100 values, and one that carries languages holds 16", () => {
  const document = compiled(mangaDexWithScores());
  const allowed = (operation, path, name, count) => {
    const url = new URL(path, "https://api.mangadex.org");
    for (let index = 0; index < count; index += 1) url.searchParams.append(name, "en");
    return validatePlanIntent(document, document.operations.get(operation), intent(url.href)).ok;
  };
  assert.equal(allowed("search", "/statistics/manga", "manga[]", 100), true);
  assert.equal(allowed("search", "/statistics/manga", "manga[]", 101), false);
  assert.equal(allowed("search", "/manga", "availableTranslatedLanguage[]", 16), true);
  assert.equal(allowed("search", "/manga", "availableTranslatedLanguage[]", 17), false);
  assert.equal(allowed("chapters", "/manga/a/feed", "translatedLanguage[]", 16), true);
  assert.equal(allowed("chapters", "/manga/a/feed", "translatedLanguage[]", 17), false);

  const declared = compiled({
    schemaVersion: 2,
    id: "languages",
    version: "1.0.0",
    domains: ["api.example.com"],
    operations: {
      search: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/search" },
        language: { mode: "repeated", queryParam: "lang" },
      },
    },
  });
  const languages = (count) =>
    validatePlanIntent(
      declared,
      declared.operations.get("search"),
      intent(`https://api.example.com/search?${Array(count).fill("lang=en").join("&")}`),
    ).ok;
  assert.equal(languages(16), true);
  assert.equal(languages(17), false);
});

test("extended browse operations (browseTrending/Recent/TopRated/Finished/Genre) compile and enforce genre safety", async () => {
  const extendedDoc = {
    schemaVersion: 2,
    id: "extended-shop",
    name: "Extended shop gateway descriptor",
    version: "1.0.0",
    source: "https://api.example.com",
    domains: ["api.example.com"],
    languages: ["en", "es"],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: [
      "browseLatest",
      "browsePopular",
      "browseTrending",
      "browseRecent",
      "browseTopRated",
      "browseFinished",
      "browseGenre",
    ],
    operations: {
      browseLatest: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.example.com/titles?sort=latest&page={page}" },
      },
      browsePopular: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.example.com/titles?sort=popular&page={page}" },
      },
      browseTrending: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.example.com/titles?sort=trending&page={page}" },
      },
      browseRecent: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.example.com/titles?sort=recent&page={page}" },
      },
      browseTopRated: {
        response: "json",
        contentTypes: ["application/json"],
        request: { method: "GET", url: "https://api.example.com/titles?sort=rating&page={page}" },
      },
      browseFinished: {
        response: "json",
        contentTypes: ["application/json"],
        request: {
          method: "GET",
          url: "https://api.example.com/titles?status=completed&page={page}",
        },
      },
      browseGenre: {
        response: "json",
        contentTypes: ["application/json"],
        request: {
          method: "GET",
          url: "https://api.example.com/genres/{genre}?page={page}",
          params: {
            genre: { type: "string", maxLength: 64, enum: ["action", "slice-of-life"] },
            page: { type: "integer" },
          },
        },
      },
    },
  };
  const doc = compiled(extendedDoc);
  assert.ok(doc.operations.get("browseTrending"));
  assert.ok(doc.operations.get("browseRecent"));
  assert.ok(doc.operations.get("browseTopRated"));
  const finished = doc.operations.get("browseFinished");
  const genre = doc.operations.get("browseGenre");
  assert.ok(finished);
  assert.ok(genre);

  assert.equal(
    validatePlanIntent(
      doc,
      finished,
      intent("https://api.example.com/titles?status=completed&page=2"),
    ).ok,
    true,
  );
  assert.equal(
    validatePlanIntent(
      doc,
      finished,
      intent("https://api.example.com/titles?status=ongoing&page=2"),
    ).ok,
    false,
  );

  // Valid path-based browseGenre
  assert.equal(
    validatePlanIntent(doc, genre, intent("https://api.example.com/genres/action?page=1")).ok,
    true,
  );
  assert.equal(
    validatePlanIntent(doc, genre, intent("https://api.example.com/genres/slice-of-life?page=1"))
      .ok,
    true,
  );
  // Rejects value outside enum, path traversal, double encoding, extra segment, host override
  for (const badUrl of [
    "https://api.example.com/genres/horror?page=1",
    "https://api.example.com/genres/../admin?page=1",
    "https://api.example.com/genres/%2e%2e?page=1",
    "https://api.example.com/genres/%252e%252e?page=1",
    "https://api.example.com/genres/action%2f..%2fadmin?page=1",
    "https://api.example.com/genres/action/extra?page=1",
    "https://evil.example/genres/action?page=1",
    "https://api.example.com@evil.example/genres/action?page=1",
  ]) {
    assert.equal(validatePlanIntent(doc, genre, intent(badUrl)).ok, false, badUrl);
  }

  // Query-based browseGenre rejects path traversal, URL injection, missing/repeated genre
  const queryGenreDoc = compiled({
    schemaVersion: 2,
    id: "query-genre-shop",
    version: "1.0.0",
    domains: ["api.example.com"],
    operations: {
      browseGenre: {
        response: "json",
        contentTypes: ["application/json"],
        request: {
          method: "GET",
          url: "https://api.example.com/titles?genre={genre}&page={page}",
          params: { genre: { type: "string" }, page: { type: "integer" } },
        },
      },
    },
  });
  const queryGenre = queryGenreDoc.operations.get("browseGenre");
  assert.ok(queryGenre);
  assert.equal(
    validatePlanIntent(
      queryGenreDoc,
      queryGenre,
      intent("https://api.example.com/titles?genre=Slice%20of%20Life&page=1"),
    ).ok,
    true,
  );
  for (const badUrl of [
    "https://api.example.com/titles?genre=../admin&page=1",
    "https://api.example.com/titles?genre=action/../../etc&page=1",
    "https://api.example.com/titles?genre=https://evil.example&page=1",
    "https://api.example.com/titles?genre=%2e%2e%2fadmin&page=1",
    "https://api.example.com/titles?genre=&page=1",
    "https://api.example.com/titles?page=1",
    "https://api.example.com/titles?genre=action&genre=romance&page=1",
  ]) {
    assert.equal(validatePlanIntent(queryGenreDoc, queryGenre, intent(badUrl)).ok, false, badUrl);
  }

  // Missing {genre} placeholder in browseGenre fails compile
  const missingPlaceholder = compileReviewedDocument({
    schemaVersion: 2,
    id: "bad-genre-shop",
    version: "1.0.0",
    domains: ["api.example.com"],
    operations: {
      browseGenre: {
        response: "json",
        request: { method: "GET", url: "https://api.example.com/titles?page={page}" },
      },
    },
  });
  assert.equal(missingPlaceholder.ok, false);

  // Full gateway /fetch routing allows browseFinished & browseGenre (and caches them), refuses traversal
  const policy = await createPolicyArtifact([
    {
      providerId: "extended-shop",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: extendedDoc,
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () => Response.json({ data: [{ id: "1", title: "One" }] }),
  });
  const okFinished = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/titles?status=completed&page=1",
      harness.token,
      {},
      {
        providerId: "extended-shop",
        version: "1.0.0",
        operation: "browseFinished",
      },
    ),
  );
  assert.equal(okFinished.status, 200);

  const okGenre = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/genres/action?page=1",
      harness.token,
      {},
      {
        providerId: "extended-shop",
        version: "1.0.0",
        operation: "browseGenre",
      },
    ),
  );
  assert.equal(okGenre.status, 200);

  const deniedTraversal = await harness.gateway.handle(
    targetRequest(
      "https://api.example.com/genres/%2e%2e?page=1",
      harness.token,
      {},
      {
        providerId: "extended-shop",
        version: "1.0.0",
        operation: "browseGenre",
      },
    ),
  );
  assert.equal(deniedTraversal.status, 403);
  assert.equal(upstreamCalls(harness.calls, "api.example.com").length, 2);
});

test("a static-index clientFilter search recipe compiles cleanly without {query} and stays fail-closed", async () => {
  const staticSearchDoc = {
    schemaVersion: 2,
    id: "static-index-shop",
    version: "1.0.0",
    domains: ["api.static-shop.example"],
    operations: {
      search: {
        response: "json",
        request: {
          method: "GET",
          url: "https://api.static-shop.example/api/series",
          headers: { accept: "application/json" },
        },
        clientFilter: {
          fields: ["title", "altTitles"],
          match: "tokens",
          cacheTtlMs: 300_000,
        },
      },
    },
  };

  const doc = compiled(staticSearchDoc);
  const searchPlan = doc.operations.get("search");
  assert.ok(searchPlan);
  assert.equal(searchPlan.method, "GET");
  assert.deepEqual(searchPlan.origins, ["https://api.static-shop.example"]);
  assert.deepEqual(searchPlan.paths, ["/api/series"]);
  assert.equal(searchPlan.query.size, 0);

  // Exact static-index GET succeeds
  assert.equal(
    validatePlanIntent(
      doc,
      searchPlan,
      intent("https://api.static-shop.example/api/series", { accept: "application/json" }),
    ).ok,
    true,
  );

  // Undeclared query param (?q=...) is denied fail-closed
  const extraQuery = validatePlanIntent(
    doc,
    searchPlan,
    intent("https://api.static-shop.example/api/series?q=solo"),
  );
  assert.equal(extraQuery.ok, false);
  assert.equal(extraQuery.constraint, "query");

  // Undeclared path is denied
  const wrongPath = validatePlanIntent(
    doc,
    searchPlan,
    intent("https://api.static-shop.example/api/other"),
  );
  assert.equal(wrongPath.ok, false);
  assert.equal(wrongPath.constraint, "path");

  // Undeclared header is denied
  const extraHeader = validatePlanIntent(
    doc,
    searchPlan,
    intent("https://api.static-shop.example/api/series", { "x-requested-with": "XMLHttpRequest" }),
  );
  assert.equal(extraHeader.ok, false);
  assert.equal(extraHeader.constraint, "header");

  // Non-GET method is denied
  const postAttempt = validatePlanIntent(doc, searchPlan, {
    url: "https://api.static-shop.example/api/series",
    method: "POST",
    body: "{}",
  });
  assert.equal(postAttempt.ok, false);
  assert.equal(postAttempt.constraint, "method");

  // End-to-end gateway /fetch allows static catalog fetch and denies forged query
  const policy = await createPolicyArtifact([
    {
      providerId: "static-index-shop",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: staticSearchDoc,
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () => Response.json({ data: [{ slug: "solo", name: "Solo Leveling" }] }),
  });
  const okCatalog = await harness.gateway.handle(
    targetRequest(
      "https://api.static-shop.example/api/series",
      harness.token,
      {},
      { providerId: "static-index-shop", version: "1.0.0", operation: "search" },
    ),
  );
  assert.equal(okCatalog.status, 200);

  const deniedQuery = await harness.gateway.handle(
    targetRequest(
      "https://api.static-shop.example/api/series?q=solo",
      harness.token,
      {},
      { providerId: "static-index-shop", version: "1.0.0", operation: "search" },
    ),
  );
  assert.equal(deniedQuery.status, 403);
  assert.equal(upstreamCalls(harness.calls, "api.static-shop.example").length, 1);
});

test("resource cover and page plans accept bare numeric cache-buster timestamps and refuse other queries", () => {
  const doc = compiled({
    schemaVersion: 2,
    id: "timestamped-covers",
    version: "1.0.0",
    domains: ["cdn.example.test"],
    operations: {
      search: {
        response: "html",
        request: { method: "GET", url: "https://cdn.example.test/list" },
      },
    },
    resources: {
      cover: {
        origins: ["https://cdn.example.test"],
        pathTemplates: ["/{*path}"],
        contentTypes: ["image/*"],
      },
      page: {
        origins: ["https://cdn.example.test"],
        pathTemplates: ["/{*path}"],
        contentTypes: ["image/*"],
      },
    },
  });
  const cover = doc.resources.get("cover");
  const page = doc.resources.get("page");
  const search = doc.operations.get("search");
  assert.ok(cover && page && search);

  assert.equal(
    validatePlanIntent(doc, cover, intent("https://cdn.example.test/covers/a.jpg?1359562508")).ok,
    true,
  );
  assert.equal(
    validatePlanIntent(doc, page, intent("https://cdn.example.test/pages/1.webp?1786358505")).ok,
    true,
  );
  assert.equal(
    validatePlanIntent(doc, cover, intent("https://cdn.example.test/covers/a.jpg?v=2026")).ok,
    true,
  );

  // Refuse non-numeric bare queries, valued numeric params, multiple cache busters, overly long stamps, and metadata ops
  for (const bad of [
    "https://cdn.example.test/covers/a.jpg?token",
    "https://cdn.example.test/covers/a.jpg?1359562508=1",
    "https://cdn.example.test/covers/a.jpg?1359562508&1359562509",
    "https://cdn.example.test/covers/a.jpg?v=1&1359562508",
    "https://cdn.example.test/covers/a.jpg?12345678901234567",
  ]) {
    const res = validatePlanIntent(doc, cover, intent(bad));
    assert.equal(res.ok, false, `expected ${bad} to be denied`);
    assert.equal(res.constraint, "query");
  }
  const metaNumeric = validatePlanIntent(
    doc,
    search,
    intent("https://cdn.example.test/list?1359562508"),
  );
  assert.equal(metaNumeric.ok, false);
  assert.equal(metaNumeric.constraint, "query");
});
