/** Image resources: cache-buster query and their own host pace (#894). */
import assert from "node:assert/strict";
import test from "node:test";

import { createHarness, createQuotaNamespace, targetRequest } from "./harness.mjs";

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

test("images on a host that also serves metadata have the image pace too", async () => {
  const statuses = await statusesOf(
    { providerId: "manhwaus", version: "1.0.0", operation: "cover" },
    fourteen((index) => `https://manhwaus.net/thumbnail/t${index}.jpg`),
  );
  assert.deepEqual(new Set(statuses), new Set([200]));
});

for (const [what, identity, url] of [
  ["a page", "manhwaus", (index) => `https://manhwaus.net/thumbnail/title-${index}`],
  [
    "a page with an image name",
    "manhwaus",
    (index) => `https://manhwaus.net/webtoon/t-${index}.jpg`,
  ],
  [
    "a page cut before its image name",
    "manhwaus",
    (index) => `https://manhwaus.net/webtoon/t-${index};.jpg`,
  ],
  ["a page of the www host", "manhwaus", (index) => `https://www.manhwaus.net/webtoon/t-${index}`],
  ["a dotted host", "manhwaus", (index) => `https://manhwaus.net./thumbnail/title-${index}`],
]) {
  test(`${what} asked for as a picture keeps the metadata pace of its host`, async () => {
    const statuses = await statusesOf(
      { providerId: identity, version: "1.0.0", operation: "cover" },
      fourteen(url),
    );
    assert.notEqual(statuses[0], 429);
    assert.equal(statuses[13], 429);
  });
}

test("MangaDex keeps its pace under a dotted host", async () => {
  const statuses = await statusesOf(
    { operation: "cover" },
    fourteen((index) => `https://uploads.mangadex.org./covers/m${index}/c.jpg`),
  );
  assert.equal(statuses[13], 429);
});

test("a turn is given back when the limiter fails after the wait", async () => {
  const env = { USER_RPM: "600", USER_BURST: "1", QUOTA_HOLD_MS: "1000" };
  const { actions, quotaNamespace } = trackedQuota(env);
  const failing = {
    idFromName: quotaNamespace.idFromName,
    get: (id) => ({
      fetch: async (request) => {
        const { action } = await request.clone().json();
        if (action === "park_check") return new Response("down", { status: 500 });
        return quotaNamespace.get(id).fetch(request);
      },
    }),
  };
  const harness = await createHarness({
    env,
    handler: image,
    quotaNamespace: failing,
    sleep: async () => {},
  });
  const page = (index) =>
    harness.gateway.handle(
      targetRequest(
        `https://uploads.mangadex.org/data/h/${index}.jpg`,
        harness.token,
        {},
        {
          operation: "page",
        },
      ),
    );
  const first = await page(1);
  assert.equal(first.status, 200);
  await first.arrayBuffer();
  assert.equal((await page(2)).status, 503);
  const count = (name) => actions.filter((action) => action === name).length;
  assert.equal(count("admit"), 2);
  assert.equal(count("release"), 2);
});

test("pictures waiting their turn stop when the source answers 429 meanwhile", async () => {
  const env = { IMAGE_RPM: "1200", IMAGE_BURST: "2", QUOTA_HOLD_MS: "1000" };
  const { actions, quotaNamespace } = trackedQuota(env);
  const waiting = [];
  let sent = 0;
  const harness = await createHarness({
    env,
    quotaNamespace,
    sleep: () => new Promise((resolve) => waiting.push(resolve)),
    handler: () => {
      sent += 1;
      return new Response("slow down", { status: 429, headers: { "retry-after": "30" } });
    },
  });
  let answered = 0;
  const pages = Array.from({ length: 8 }, async (_, index) => {
    const response = await asura(harness, PAGE.replace("001", `${index}`), "page");
    answered += 1;
    return response;
  });
  // Two go out at once, whichever come first; the others hold a later turn until the source has
  // said stop.
  const giveUp = Date.now() + 2_000;
  while (Date.now() < giveUp && (answered < 2 || answered + waiting.length < 8)) {
    await new Promise(setImmediate);
  }
  assert.equal(waiting.length, 6);
  for (const wake of waiting) wake();
  const responses = await Promise.all(pages);
  assert.deepEqual(new Set(responses.map((response) => response.status)), new Set([429]));
  assert.equal(sent, 2);
  assert.equal(actions.filter((action) => action === "park_check").length, 6);
});

/** The production quota object, with every action it is asked for. */
function trackedQuota(env) {
  const { namespace } = createQuotaNamespace(env);
  const actions = [];
  return {
    actions,
    quotaNamespace: {
      idFromName: (name) => namespace.idFromName(name),
      get: (id) => ({
        fetch: async (request) => {
          actions.push((await request.clone().json()).action);
          return namespace.get(id).fetch(request);
        },
      }),
    },
  };
}

test("a page image asks the quota object once, and a denied request once", async () => {
  const { actions, quotaNamespace } = trackedQuota({});
  const harness = await createHarness({ handler: image, quotaNamespace });
  await (await asura(harness, PAGE, "page")).arrayBuffer();
  assert.deepEqual(actions, ["policy_read", "admit"]);

  actions.length = 0;
  const denied = await harness.gateway.handle(targetRequest(PAGE, "x.y.z"));
  assert.equal(denied.status, 401);
  assert.deepEqual(actions, ["count"]);
});

test("a chapter's pages load side by side, past the metadata concurrency", async () => {
  const enough = 31;
  let running = 0;
  let release;
  // Every picture waits until enough of them are open together; a slow machine only takes longer.
  const together = new Promise((resolve) => {
    release = resolve;
  });
  const giveUp = setTimeout(() => release("never together"), 10_000);
  const harness = await createHarness({
    env: { HOST_CONCURRENCY: "8", QUOTA_HOLD_MS: "0" },
    handler: async () => {
      running += 1;
      if (running === enough) release("together");
      await together;
      return image();
    },
  });
  const pages = Array.from({ length: 60 }, (_, index) => PAGE.replace("001", `${index}`));
  const responses = await Promise.all(pages.map((url) => asura(harness, url, "page")));
  assert.deepEqual(new Set(responses.map((response) => response.status)), new Set([200]));
  assert.equal(await together, "together");
  clearTimeout(giveUp);
});

test("an image over the pace waits its turn once instead of asking again", async () => {
  const env = { IMAGE_RPM: "1200", IMAGE_BURST: "2", QUOTA_HOLD_MS: "1000" };
  const { actions, quotaNamespace } = trackedQuota(env);
  const waits = [];
  const harness = await createHarness({
    env,
    quotaNamespace,
    handler: image,
    sleep: async (ms) => void waits.push(ms),
  });
  const statuses = [];
  // Half of 1200 a minute is one account's share: 10 a second.
  for (let index = 0; index < 13; index += 1) {
    statuses.push((await asura(harness, PAGE.replace("001", `${index}`), "page")).status);
  }
  assert.deepEqual(statuses, [...Array(12).fill(200), 429]);
  assert.deepEqual(waits, [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  // Waiting costs one look at whether the source has said stop, never another turn.
  assert.equal(actions.filter((action) => action === "admit").length, 13);
  assert.equal(actions.filter((action) => action === "park_check").length, 10);
});

test("an image host that answers 429 still parks the source", async () => {
  const harness = await createHarness({
    handler: () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } }),
  });
  assert.equal((await asura(harness, PAGE, "page")).status, 429);
  const next = await asura(harness, PAGE.replace("001", "002"), "page");
  assert.equal(next.status, 429);
  assert.equal((await next.json()).scope, "endpoint_parked");
  const upstream = harness.calls.filter(({ url }) => url.startsWith("https://cdn.asurascans.com"));
  assert.equal(upstream.length, 1);
});
