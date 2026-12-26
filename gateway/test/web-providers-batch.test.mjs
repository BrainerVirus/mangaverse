/**
 * Offline gateway descriptor compilation, recipe alignment, Referer enforcement,
 * and same-origin redirect verification for the #804 GET-only web provider batch.
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

import { documentDigest } from "../src/canonical.ts";
import { compileReviewedDocument } from "../src/plan.ts";
import { createHarness, createPolicyArtifact, targetRequest, upstreamCalls } from "./harness.mjs";

const HIGH_LIMITS = {
  USER_RPM: "1000",
  USER_BURST: "100",
  HOST_RPM: "1000",
  HOST_BURST: "100",
  HOST_CONCURRENCY: "16",
};

const FIXTURES_ROOT = new URL(
  "../../packages/extensions-sdk/src/recipe/fixtures/",
  import.meta.url,
);

function loadFixtureJson(relativePath) {
  return JSON.parse(readFileSync(new URL(relativePath, FIXTURES_ROOT), "utf8"));
}

function htmlResponse(body = "<html>ok</html>", status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

function imageResponse(bytes = new Uint8Array([0xff, 0xd8, 0xff]), status = 200) {
  return new Response(bytes, {
    status,
    headers: { "content-type": "image/jpeg" },
  });
}

const PROVIDERS = [
  {
    id: "weebcentral",
    referer: "https://weebcentral.com/",
    operations: [
      {
        operation: "search",
        url: "https://weebcentral.com/search/data?text=naruto&sort=Best%20Match&order=Descending&display_mode=Full%20Display&limit=20&offset=0",
      },
      {
        operation: "browseLatest",
        url: "https://weebcentral.com/search/data?sort=Latest%20Updates&order=Descending&display_mode=Full%20Display&limit=20&offset=0",
      },
      {
        operation: "browsePopular",
        url: "https://weebcentral.com/search/data?sort=Popularity&order=Descending&display_mode=Full%20Display&limit=20&offset=0",
      },
      {
        operation: "detail",
        url: "https://weebcentral.com/series/01J76XY7E827QQQT0ERKCGH4CD",
      },
      {
        operation: "chapters",
        url: "https://weebcentral.com/series/01J76XY7E827QQQT0ERKCGH4CD/full-chapter-list",
      },
      {
        operation: "pages",
        url: "https://weebcentral.com/chapters/01J76XYZY082SV13G02H90QZB1/images?is_prev=False&current_page=1&reading_style=long_strip",
      },
    ],
    resources: [
      {
        operation: "cover",
        url: "https://temp.compsci88.com/cover/fallback/01J76XY7E827QQQT0ERKCGH4CD.jpg",
      },
      {
        operation: "page",
        url: "https://hot.planeptune.us/manga/Naruto/0001-001.png",
      },
    ],
  },
  {
    id: "mangapill",
    referer: "https://mangapill.com/",
    operations: [
      { operation: "search", url: "https://mangapill.com/search?q=naruto&page=1" },
      { operation: "browseLatest", url: "https://mangapill.com/mangas/new" },
      { operation: "browsePopular", url: "https://mangapill.com/" },
      { operation: "detail", url: "https://mangapill.com/manga/3069" },
      { operation: "chapters", url: "https://mangapill.com/manga/3069" },
      { operation: "pages", url: "https://mangapill.com/chapters/3069-10001000" },
    ],
    resources: [
      { operation: "cover", url: "https://cdn.readdetectiveconan.com/file/mangapill/i/3069.jpg" },
      {
        operation: "page",
        url: "https://cdn.readdetectiveconan.com/file/mangap/3069/10001000/1.jpg",
      },
    ],
    redirects: [
      {
        operation: "detail",
        fromUrl: "https://mangapill.com/manga/2",
        toUrl: "https://mangapill.com/manga/2/one-piece",
      },
      {
        operation: "pages",
        fromUrl: "https://mangapill.com/chapters/2-10001000",
        toUrl: "https://mangapill.com/chapters/2-10001000/one-piece-chapter-1",
      },
    ],
  },
  {
    id: "tmomanhwa",
    referer: "https://tmomanhwa.com/",
    operations: [
      { operation: "search", url: "https://tmomanhwa.com/search/?s=rebelde" },
      { operation: "browseLatest", url: "https://tmomanhwa.com/biblioteca/page/1/" },
      { operation: "browsePopular", url: "https://tmomanhwa.com/leer-manhwa-18/" },
      { operation: "detail", url: "https://tmomanhwa.com/manhwa/domando-la-chica-rebelde/" },
      { operation: "chapters", url: "https://tmomanhwa.com/manhwa/domando-la-chica-rebelde/" },
      {
        operation: "pages",
        url: "https://tmomanhwa.com/manhwa/domando-la-chica-rebelde/capitulo-1/",
      },
    ],
    resources: [
      {
        operation: "cover",
        url: "https://tmomanhwa.com/uploads/domando-la-chica-rebelde-thumbnail.jpg",
      },
      {
        operation: "page",
        url: "https://img03.tmomanhwa.com/chapters/169/1/1-37b.jpg",
      },
    ],
  },
  {
    id: "zonatmo",
    referer: "https://zonatmo.org/",
    operations: [
      { operation: "search", url: "https://zonatmo.org/biblioteca?title=one&page=1" },
      {
        operation: "browseLatest",
        url: "https://zonatmo.org/biblioteca?order_item=creation&order_dir=desc&page=1",
      },
      {
        operation: "browsePopular",
        url: "https://zonatmo.org/biblioteca?order_item=likes_count&order_dir=desc&page=1",
      },
      { operation: "detail", url: "https://zonatmo.org/library/manga/8232/x" },
      { operation: "chapters", url: "https://zonatmo.org/library/manga/8232/x" },
      { operation: "pages", url: "https://zonatmo.org/view_uploads/495525" },
    ],
    resources: [
      { operation: "cover", url: "https://zonatmo.org/tc/8232-36cd004627.webp" },
      {
        operation: "page",
        url: "https://storage2.zonatmo.org/chapters/495525/1f3abd1ce9c5bdb4114c09021280f2ed.webp",
      },
    ],
    redirects: [
      {
        operation: "detail",
        fromUrl: "https://zonatmo.org/library/manga/31352/x",
        toUrl: "https://zonatmo.org/library/manhwa/31352/la-ventura-del-caballero-blanco-2",
      },
    ],
  },
];

test("web provider batch: all 4 unsigned gateway descriptors compile cleanly and align with their recipes", async () => {
  for (const spec of PROVIDERS) {
    const recipe = loadFixtureJson(`${spec.id}/${spec.id}.recipe.json`);
    const descriptor = loadFixtureJson(`${spec.id}/gateway-descriptor.unsigned.json`);

    assert.equal(descriptor.schemaVersion, 2);
    assert.equal(descriptor.id, recipe.id);
    assert.equal(descriptor.version, recipe.version);
    assert.equal(descriptor.source, recipe.source);
    assert.deepEqual(descriptor.domains, recipe.domains);
    assert.deepEqual(descriptor.languages, recipe.languages);
    assert.deepEqual(descriptor.contentFlags, recipe.contentFlags);
    assert.deepEqual(descriptor.capabilities, recipe.capabilities);

    for (const [opName, recipeOp] of Object.entries(recipe.operations)) {
      const descOp = descriptor.operations[opName];
      assert.ok(descOp, `${spec.id} descriptor missing operation ${opName}`);
      assert.equal(descOp.request.method, "GET", `${spec.id}.${opName} must be GET`);
      assert.equal(descOp.request.url, recipeOp.request.url);
    }

    const compiled = compileReviewedDocument(descriptor);
    assert.equal(
      compiled.ok,
      true,
      `${spec.id} descriptor failed to compile: ${compiled.ok ? "" : compiled.error.message}`,
    );
    const digest = await documentDigest(descriptor);
    assert.match(digest, /^[a-f0-9]{64}$/);
  }
});

test("web provider batch: gateway proxies all operations, resources with policy Referer, and declared same-origin redirects", async () => {
  const entries = PROVIDERS.map((spec) => {
    const doc = loadFixtureJson(`${spec.id}/gateway-descriptor.unsigned.json`);
    return {
      providerId: doc.id,
      version: doc.version,
      revision: 1,
      enabled: true,
      document: doc,
    };
  });

  const policy = await createPolicyArtifact(entries);
  const seen = [];
  const redirectMap = new Map(
    PROVIDERS.flatMap((spec) => (spec.redirects ?? []).map((item) => [item.fromUrl, item.toUrl])),
  );

  const harness = await createHarness({
    policy,
    env: {
      ...HIGH_LIMITS,
      GATEWAY_TRUST_ROOT: JSON.stringify({ publisherKeys: policy.publisherKeys }),
    },
    handler: (url, init) => {
      seen.push({ url, headers: init?.headers ?? {} });
      const redirectTo = redirectMap.get(url);
      if (redirectTo !== undefined) {
        return new Response(null, { status: 302, headers: { location: redirectTo } });
      }
      if (/\.(?:jpg|jpeg|png|webp)$/.test(url)) return imageResponse();
      return htmlResponse("<html>ok</html>");
    },
  });

  for (const spec of PROVIDERS) {
    for (const op of spec.operations) {
      const before = seen.length;
      const response = await harness.gateway.handle(
        targetRequest(
          op.url,
          harness.token,
          { headers: { referer: "https://attacker.example/spoof" } },
          { providerId: spec.id, version: "1.0.0", operation: op.operation },
        ),
      );
      assert.equal(
        response.status,
        200,
        `${spec.id}/${op.operation} failed: ${await response.clone().text()}`,
      );
      assert.ok(seen.length > before);
      assert.equal(seen[before].headers["referer"], undefined);
    }

    for (const res of spec.resources) {
      const before = seen.length;
      const response = await harness.gateway.handle(
        targetRequest(
          res.url,
          harness.token,
          { headers: { referer: "https://attacker.example/spoof" } },
          { providerId: spec.id, version: "1.0.0", operation: res.operation },
        ),
      );
      assert.equal(
        response.status,
        200,
        `${spec.id}/${res.operation} failed: ${await response.clone().text()}`,
      );
      assert.equal(seen.length, before + 1);
      assert.equal(
        seen[seen.length - 1].headers["referer"],
        spec.referer,
        `${spec.id}/${res.operation} must send policy-derived Referer`,
      );
    }

    for (const redir of spec.redirects ?? []) {
      const before = seen.length;
      const response = await harness.gateway.handle(
        targetRequest(
          redir.fromUrl,
          harness.token,
          {},
          { providerId: spec.id, version: "1.0.0", operation: redir.operation },
        ),
      );
      assert.equal(
        response.status,
        200,
        `${spec.id} redirect ${redir.fromUrl} -> ${redir.toUrl} failed: ${await response.clone().text()}`,
      );
      assert.equal(seen[before].url, redir.fromUrl);
      assert.equal(seen[before + 1].url, redir.toUrl);
    }
  }

  // Undeclared host or off-policy path is refused with zero upstream calls.
  const refused = await harness.gateway.handle(
    targetRequest(
      "https://evil.example/manga/1",
      harness.token,
      {},
      { providerId: "mangapill", version: "1.0.0", operation: "detail" },
    ),
  );
  assert.equal(refused.status, 403);
  assert.equal(upstreamCalls(harness.calls, "evil.example").length, 0);
});
