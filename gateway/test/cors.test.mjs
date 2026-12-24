import assert from "node:assert/strict";
import test from "node:test";

import { createHarness, targetRequest } from "./harness.mjs";

const MANGADEX = "https://api.mangadex.org/manga?limit=1";
const PROD = "https://mangaverse-web.vercel.app";
const NIGHTLY = "https://mangaverse-web-nightly.vercel.app";

function preflight(origin) {
  const headers = origin === undefined ? {} : { origin };
  return new Request("https://gateway.test/fetch", { method: "OPTIONS", headers });
}

async function fetchWithOrigin(harness, origin) {
  const init = origin === undefined ? {} : { headers: { origin } };
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token, init));
  assert.equal(response.status, 200);
  return response;
}

test("CORS unset or empty GATEWAY_ORIGIN keeps wildcard for any or no origin", async () => {
  for (const env of [
    {},
    { GATEWAY_ORIGIN: "" },
    { GATEWAY_ORIGIN: "   " },
    { GATEWAY_ORIGIN: ", ," },
  ]) {
    const harness = await createHarness({ env });
    for (const origin of [undefined, "https://evil.example", PROD]) {
      const response = await fetchWithOrigin(harness, origin);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(response.headers.get("vary"), "Origin");
      assert.equal(response.headers.get("access-control-allow-credentials"), null);
      const options = await harness.gateway.handle(preflight(origin));
      assert.equal(options.status, 204);
      assert.equal(options.headers.get("access-control-allow-origin"), "*");
      assert.equal(options.headers.get("vary"), "Origin");
    }
  }
});

test("CORS single GATEWAY_ORIGIN stays pinned to that exact origin", async () => {
  const harness = await createHarness({ env: { GATEWAY_ORIGIN: "https://app.example" } });
  const allowed = await fetchWithOrigin(harness, "https://app.example");
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://app.example");
  assert.equal(allowed.headers.get("vary"), "Origin");
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);

  for (const origin of [undefined, "https://evil.example", "https://app.example.evil.example"]) {
    const response = await fetchWithOrigin(harness, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal(response.headers.get("vary"), "Origin");
    assert.equal(response.headers.has("access-control-allow-origin"), false);
  }
});

test("CORS comma-separated GATEWAY_ORIGIN allows each listed origin exactly", async () => {
  const harness = await createHarness({
    env: { GATEWAY_ORIGIN: ` ${PROD} , , ${NIGHTLY} ` },
  });
  for (const origin of [PROD, NIGHTLY]) {
    const response = await fetchWithOrigin(harness, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("vary"), "Origin");
  }
  const caseInsensitive = await fetchWithOrigin(harness, "HTTPS://MANGAVERSE-WEB.VERCEL.APP");
  assert.equal(caseInsensitive.headers.get("access-control-allow-origin"), PROD);
});

test("CORS unlisted origins and lookalikes get no allow-origin header", async () => {
  const harness = await createHarness({
    env: {
      GATEWAY_ORIGIN: `${PROD},${NIGHTLY}`,
      USER_RPM: "1000",
      USER_BURST: "100",
      HOST_RPM: "1000",
      HOST_BURST: "100",
    },
  });
  const lookalikes = [
    "https://evil.example",
    `${PROD}.evil.example`,
    "https://web.vercel.app",
    "https://mangaverse-web.vercel.app/",
    `${NIGHTLY}.evil.example`,
    "https://mangaverse-web-nightly.vercel.app.evil.example",
    "null",
    "http://mangaverse-web.vercel.app",
  ];
  for (const origin of lookalikes) {
    const response = await fetchWithOrigin(harness, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), null, origin);
    assert.equal(response.headers.has("access-control-allow-origin"), false, origin);
    assert.equal(response.headers.get("vary"), "Origin", origin);
  }
});

test("CORS invalid GATEWAY_ORIGIN entries fail closed", async () => {
  const invalidConfigs = [
    "not-a-url",
    `${PROD}/`,
    `${PROD}/path`,
    `${PROD}/?q=1`,
    `${PROD}#frag`,
    "https://user:pass@app.example",
    "ftp://app.example",
    "https://",
    "*",
    `${PROD}, not-a-url`,
    `${PROD}, *`,
  ];
  for (const config of invalidConfigs) {
    const harness = await createHarness({ env: { GATEWAY_ORIGIN: config } });
    for (const origin of [PROD, "https://app.example", "*", undefined]) {
      const response = await fetchWithOrigin(harness, origin);
      assert.equal(
        response.headers.get("access-control-allow-origin"),
        null,
        `${config} <- ${origin}`,
      );
      assert.equal(response.headers.get("vary"), "Origin", config);
      const options = await harness.gateway.handle(preflight(origin));
      assert.equal(options.status, 204);
      assert.equal(options.headers.get("access-control-allow-origin"), null, `${config} OPTIONS`);
      assert.equal(options.headers.get("vary"), "Origin", config);
    }
  }
});

test("CORS preflight and fetch responses carry identical CORS policy headers", async () => {
  const harness = await createHarness({ env: { GATEWAY_ORIGIN: `${PROD},${NIGHTLY}` } });
  const names = [
    "access-control-allow-origin",
    "access-control-allow-methods",
    "access-control-allow-headers",
    "access-control-expose-headers",
    "access-control-max-age",
    "vary",
  ];
  for (const origin of [PROD, NIGHTLY, "https://evil.example", undefined]) {
    const options = await harness.gateway.handle(preflight(origin));
    const fetchResponse = await fetchWithOrigin(harness, origin);
    for (const name of names) {
      assert.equal(
        options.headers.get(name),
        fetchResponse.headers.get(name),
        `${origin ?? "no-origin"}: ${name}`,
      );
    }
    assert.equal(options.headers.get("access-control-allow-methods"), "GET, POST, OPTIONS");
    assert.equal(options.headers.get("access-control-allow-credentials"), null);
    assert.equal(fetchResponse.headers.get("access-control-allow-credentials"), null);
  }
});

test("CORS applies to health and unknown-path JSON responses too", async () => {
  const harness = await createHarness({
    env: { GATEWAY_ORIGIN: `${PROD},${NIGHTLY}`, HEALTH_TOKEN: "cors-health-token" },
  });
  const health = await harness.gateway.handle(
    new Request("https://gateway.test/health", {
      headers: { "x-health-token": "cors-health-token", origin: NIGHTLY },
    }),
  );
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("access-control-allow-origin"), NIGHTLY);
  assert.equal(health.headers.get("vary"), "Origin");

  const notFound = await harness.gateway.handle(
    new Request("https://gateway.test/nope", { headers: { origin: PROD } }),
  );
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get("access-control-allow-origin"), PROD);

  const unknownOrigin = await harness.gateway.handle(
    new Request("https://gateway.test/nope", { headers: { origin: "https://evil.example" } }),
  );
  assert.equal(unknownOrigin.headers.get("access-control-allow-origin"), null);
});
