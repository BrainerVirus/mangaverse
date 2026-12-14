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
import { createPolicyArtifact } from "./harness.mjs";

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
    "07b7a9fd8053166d4274a0e9e5416c7649105e6121baf09ad85a3e8edb6267be",
  );
  const reordered = Object.fromEntries(Object.entries(document).reverse());
  assert.equal(canonicalDocumentText(reordered), canonicalDocumentText(document));
});

test("the committed policy compiles, verifies every digest and keeps MangaDex enabled", async () => {
  const registry = createPolicyRegistry(policyArtifact);
  const summary = await registry.summary();
  assert.equal(summary.failures, 0);
  assert.equal(summary.minimumClientVersion, 2);
  assert.equal(summary.entries.length, 1);
  const [entry] = summary.entries;
  assert.equal(entry.providerId, "mangadex");
  assert.equal(entry.version, "0.1.1");
  assert.equal(entry.enabled, true);
  assert.deepEqual(entry.operations, ["search", "detail", "chapters", "pages"]);
  assert.deepEqual(entry.resources, ["cover", "page"]);
  assert.equal(await documentDigest(policyArtifact.entries[0].document), entry.digest);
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
    version: "0.1.1",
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
    version: "0.1.1",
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

test("the S9 v1 MangaDex recipe compiles with its origin, path, query and literal grant", () => {
  const document = compiled(example("mangadex"));
  const search = document.operations.get("search");
  assert.ok(search);
  assert.deepEqual(search.origins, ["https://api.mangadex.org"]);
  assert.deepEqual(search.paths, ["/manga"]);
  assert.ok(search.query.get("limit")?.dynamic);
  assert.deepEqual(search.query.get("includes[]")?.literalValues, ["cover_art"]);
  assert.deepEqual(search.query.get("contentRating[]")?.literalValues, ["safe", "suggestive"]);
  assert.ok(
    validatePlanIntent(
      document,
      search,
      intent(
        "https://api.mangadex.org/manga?limit=24&offset=0&title=one&includes[]=cover_art&contentRating[]=safe",
      ),
    ).ok,
  );
  const undeclaredQuery = validatePlanIntent(
    document,
    search,
    intent("https://api.mangadex.org/manga?limit=24&order[chapter]=asc"),
  );
  assert.equal(undeclaredQuery.ok, false);
  assert.equal(undeclaredQuery.constraint, "query");
  const changedLiteral = validatePlanIntent(
    document,
    search,
    intent("https://api.mangadex.org/manga?contentRating[]=erotica"),
  );
  assert.equal(changedLiteral.ok, false);
  assert.equal(changedLiteral.constraint, "query");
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
  const post = compileReviewedDocument({
    ...base,
    operations: {
      search: {
        ...base.operations.search,
        request: { method: "POST", url: "https://api.example.com/search" },
      },
    },
  });
  assert.equal(post.ok, false);
  const unknownOperation = compileReviewedDocument({
    ...base,
    operations: { login: base.operations.search },
  });
  assert.equal(unknownOperation.ok, false);
});
