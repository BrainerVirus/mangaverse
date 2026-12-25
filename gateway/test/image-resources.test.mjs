/** Image resources: cache-buster query and their own host pace (#894). */
import assert from "node:assert/strict";
import test from "node:test";

import { createHarness, targetRequest } from "./harness.mjs";

const image = () =>
  new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/webp" } });

const PAGE = "https://cdn.asurascans.com/asura-images/chapters/x/1/001.webp";

function asura(harness, url, operation) {
  const identity = { providerId: "asurascans", version: "1.0.0", operation };
  return harness.gateway.handle(targetRequest(url, harness.token, {}, identity));
}

test("a page image with the source's cache-buster is served", async () => {
  const harness = await createHarness({ handler: image });
  const response = await asura(harness, `${PAGE}?v=1770499638`, "page");
  assert.equal(response.status, 200);
});

test("any other query on an image is still refused", async () => {
  const harness = await createHarness({ handler: image });
  for (const query of ["?token=abc", "?v=1&w=2", "?v=a%2Fb", `?v=${"9".repeat(65)}`]) {
    const response = await asura(harness, `${PAGE}${query}`, "page");
    assert.equal(response.status, 403, query);
  }
});

test("a screen of 40 covers on an image-only host is not held back", async () => {
  const harness = await createHarness({
    handler: image,
    env: { USER_RPM: "1000", USER_BURST: "100", HOST_RPM: "240", HOST_BURST: "12" },
  });
  const statuses = [];
  for (let index = 0; index < 40; index += 1) {
    const url = `https://cdn.asurascans.com/asura-images/covers/c${index}.webp`;
    statuses.push((await asura(harness, url, "cover")).status);
  }
  assert.deepEqual(new Set(statuses), new Set([200]));
});

test("metadata keeps the usual host burst", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    env: { USER_RPM: "1000", USER_BURST: "100", HOST_RPM: "240", HOST_BURST: "12" },
  });
  const statuses = [];
  for (let index = 0; index < 14; index += 1) {
    const url = `https://api.asurascans.com/api/series/s${index}`;
    statuses.push((await asura(harness, url, "detail")).status);
  }
  assert.equal(statuses[11], 200);
  assert.equal(statuses[13], 429);
});

const HOSTS = { USER_RPM: "1000", USER_BURST: "100", HOST_RPM: "240", HOST_BURST: "12" };

async function statusesOf(identity, urls) {
  const harness = await createHarness({ handler: image, env: HOSTS });
  const statuses = [];
  for (const url of urls) {
    const request = targetRequest(url, harness.token, {}, identity);
    statuses.push((await harness.gateway.handle(request)).status);
  }
  return statuses;
}

const fourteen = (url) => Array.from({ length: 14 }, (_, index) => url(index));

test("MangaDex images keep the usual host pace", async () => {
  const statuses = await statusesOf(
    { operation: "cover" },
    fourteen((index) => `https://uploads.mangadex.org/covers/m${index}/c.jpg`),
  );
  assert.equal(statuses[13], 429);
});

test("images on a host that also serves metadata keep the usual host pace", async () => {
  const statuses = await statusesOf(
    { providerId: "manhwaus", version: "1.0.0", operation: "cover" },
    fourteen((index) => `https://manhwaus.net/thumbnail/t${index}.jpg`),
  );
  assert.equal(statuses[13], 429);
});
