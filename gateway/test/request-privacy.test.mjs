/** No title, search, address or account id may reach a log or the stored counters (#764 G1). */
import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/worker.ts";
import {
  createHarness,
  createPolicyArtifact,
  createQuotaNamespace,
  mintToken,
  OTHER_USER_ID,
  targetRequest,
  targetUrl,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";

const SEARCH = "https://api.mangadex.org/manga?limit=1&title=secret-title";
const API = "api.mangadex.org";

const ok = () =>
  new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });

/** The same fields as the GET form, in the body. */
function postRequest(target, token, { identity = {}, headers = {}, body } = {}) {
  return new Request("https://gateway.test/fetch", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...headers },
    body: body ?? new URL(targetUrl(target, identity)).searchParams,
  });
}

function recordingStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async get(key) {
      return values.get(key);
    },
    async put(key, value) {
      values.set(key, structuredClone(value));
    },
  };
}

test("a POST body names the target, and its answer is shared with the GET form", async () => {
  const harness = await createHarness({ handler: ok });
  const identity = { operation: "search" };
  const post = await harness.gateway.handle(postRequest(SEARCH, harness.token, { identity }));
  assert.equal(post.status, 200);
  assert.deepEqual(await post.json(), { ok: true });
  assert.equal(upstreamCalls(harness.calls, API)[0].url, SEARCH);
  assert.equal(upstreamCalls(harness.calls, API)[0].method, "GET");

  const get = await harness.gateway.handle(targetRequest(SEARCH, harness.token, {}, identity));
  assert.equal(get.status, 200);
  assert.equal(upstreamCalls(harness.calls, API).length, 1);
});

test("a POST body gets the same checks as the GET form", async () => {
  const harness = await createHarness({ handler: ok });
  const status = async (request) => {
    const response = await harness.gateway.handle(request);
    return [response.status, (await response.json()).error];
  };
  const { token } = harness;
  assert.deepEqual(await status(postRequest(SEARCH, "forged")), [401, "unauthenticated"]);
  assert.deepEqual(await status(postRequest("https://evil.example.com/", token)), [
    403,
    "plan_denied",
  ]);
  assert.deepEqual(await status(postRequest(SEARCH, token, { identity: { legacy: true } })), [
    403,
    "plan_required",
  ]);
  assert.deepEqual(await status(postRequest(SEARCH, token, { body: "" })), [400, "bad_url"]);
  assert.deepEqual(
    await status(postRequest(SEARCH, token, { body: `url=${"a".repeat(64 * 1024)}` })),
    [403, "plan_denied"],
  );
  assert.equal(upstreamCalls(harness.calls, API).length, 0);
});

test("a POST ignores a target in its URL", async () => {
  const harness = await createHarness({ handler: ok });
  const response = await harness.gateway.handle(
    new Request(targetUrl(SEARCH), {
      method: "POST",
      headers: { authorization: `Bearer ${harness.token}` },
    }),
  );
  assert.equal(response.status, 400);
});

test("CORS allows POST", async () => {
  const { gateway } = await createHarness({});
  const response = await gateway.handle(
    new Request("https://gateway.test/fetch", { method: "OPTIONS" }),
  );
  assert.match(response.headers.get("access-control-allow-methods"), /\bPOST\b/);
});

test("an upstream 405 is rewritten to 502 so a source cannot force the client to fall back to GET", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response(JSON.stringify({ error: "method_not_allowed" }), {
        status: 405,
        headers: { "content-type": "application/json" },
      }),
  });
  const response = await harness.gateway.handle(postRequest(SEARCH, harness.token));
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {
    error: "upstream_error",
    status: 405,
    host: API,
  });
});

test("a path segment the policy does not spell out never reaches a log or the counters", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "slugs",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "slugs",
        version: "1.0.0",
        domains: ["slugs.example"],
        operations: {
          detail: {
            response: "json",
            contentTypes: ["application/json"],
            request: { method: "GET", url: "https://slugs.example/{mangaId}" },
          },
        },
        resources: {
          page: {
            origins: ["https://slugs.example"],
            pathTemplates: ["/{*path}"],
            contentTypes: ["image/jpeg"],
          },
        },
      },
    },
  ]);
  const storage = recordingStorage();
  const harness = await createHarness({
    policy,
    quotaStorage: storage,
    handler: () => new Response("slow down", { status: 429, headers: { "retry-after": "5" } }),
  });
  for (const operation of ["detail", "page"]) {
    const response = await harness.gateway.handle(
      targetRequest(
        "https://slugs.example/secret-title",
        harness.token,
        {},
        { providerId: "slugs", version: "1.0.0", operation },
      ),
    );
    assert.equal(response.status, 429);
  }
  assert.ok(harness.logs.some((event) => event.event === "upstream_parked"));
  assert.ok(harness.logs.some((event) => event.event === "quota_refused"));
  assert.equal(JSON.stringify(harness.logs).includes("secret-title"), false);
  assert.equal(JSON.stringify([...storage.values]).includes("secret-title"), false);
});

test("an unexpected error is logged by name and place, without its message", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  const request = {
    get url() {
      throw new TypeError(`Invalid URL: ${SEARCH}`);
    },
  };
  const response = await worker.fetch(request, {});
  assert.equal(response.status, 500);
  assert.equal((await response.text()).includes("secret-title"), false);
  assert.equal(lines.length, 1);
  const event = JSON.parse(lines[0]);
  assert.equal(event.event, "unhandled");
  assert.equal(event.name, "TypeError");
  assert.ok(event.stack.length > 0);
  assert.equal(lines[0].includes("secret-title"), false);
});

const DAY_MS = 86_400_000;

test("counters are stored under a tag that changes every day, never the account id", async () => {
  const storage = recordingStorage();
  const harness = await createHarness({ handler: ok, quotaStorage: storage });
  const tags = async (token) => {
    await harness.gateway.handle(targetRequest(SEARCH, token));
    return Object.keys(storage.values.get("quota").userDays);
  };
  const [first] = await tags(harness.token);
  assert.deepEqual(await tags(harness.token), [first]);
  assert.equal((await tags(harness.otherToken)).length, 2);
  const stored = JSON.stringify([...storage.values]);
  assert.equal(stored.includes(USER_ID), false);
  assert.equal(stored.includes(OTHER_USER_ID), false);

  harness.clock.advance(DAY_MS);
  const response = await harness.gateway.handle(postRequest(SEARCH, await freshToken(harness)));
  assert.equal(response.status, 200);
  const state = storage.values.get("quota");
  assert.equal(Object.keys(state.userDays).length, 1);
  assert.notEqual(Object.keys(state.userDays)[0], first);
  assert.equal(JSON.stringify(state).includes(first), false);
});

test("a restart keeps the day's tag, so it does not reset an account's allowance", async () => {
  const env = { USER_DAILY_BUDGET: "1", METADATA_CACHE_TTL_MS: "0" };
  const quota = createQuotaNamespace(env, recordingStorage());
  const harness = await createHarness({ env, handler: ok, quotaNamespace: quota.namespace });
  const send = () => harness.gateway.handle(targetRequest(SEARCH, harness.token));
  assert.equal((await send()).status, 200);
  quota.restart();
  assert.equal((await (await send()).json()).scope, "user_daily");
});

test("account ids stored by an older Worker are removed on the first request", async () => {
  const storage = recordingStorage();
  const harness = await createHarness({ handler: ok, quotaStorage: storage });
  const now = harness.clock.now();
  const bucket = { tokens: 1, updatedAt: now };
  storage.values.set("quota", {
    day: new Date(now).toISOString().slice(0, 10),
    used: 7,
    userBuckets: { [USER_ID]: bucket },
    hostUserBuckets: { [`${API}\u0000${USER_ID}`]: bucket },
    userDays: { [OTHER_USER_ID]: { day: new Date(now).toISOString().slice(0, 10), count: 3 } },
  });
  assert.equal((await harness.gateway.handle(targetRequest(SEARCH, harness.token))).status, 200);
  const state = storage.values.get("quota");
  // The request, its host lease and the release.
  assert.equal(state.used, 10);
  assert.equal(JSON.stringify(state).includes(USER_ID), false);
  assert.equal(JSON.stringify(state).includes(OTHER_USER_ID), false);
});

function freshToken(harness) {
  return mintToken(harness.keys, {
    sub: USER_ID,
    exp: Math.floor(harness.clock.now() / 1000) + 3600,
  });
}
