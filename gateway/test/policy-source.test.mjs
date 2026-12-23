/**
 * The signed policy bundle in KV (#788 S6). The rule under test: a missing, unsigned, altered,
 * wrong-channel or older bundle never opens a host that the last accepted policy closed, in a
 * warm isolate or in a new one.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { signPolicyBundle } from "../src/policy-bundle.ts";
import {
  createClock,
  createHarness,
  createPolicyArtifact,
  createQuotaNamespace,
  createTestSigningKey,
  healthRequest,
  targetRequest,
  upstreamCalls,
} from "./harness.mjs";

const KEY = "policy:active";
const ALPHA = "https://alpha.example/search?q=x";
const BETA = "https://beta.example/search?q=x";

function document(id, version = "1.0.0", host = `${id}.example`, path = "/search") {
  return {
    schemaVersion: 2,
    id,
    version,
    domains: [host],
    operations: {
      search: { response: "json", request: { method: "GET", url: `https://${host}${path}?q={q}` } },
    },
  };
}

const entry = (id, revision = 1, ...rest) => ({
  providerId: id,
  version: rest[0] ?? "1.0.0",
  revision,
  enabled: true,
  document: document(id, ...rest),
});

const signer = (key) => async (bytes) =>
  Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, key.privateKey, bytes)).toString(
    "base64url",
  );

async function setup({ bundled = [entry("alpha")], bundledRevision = 5, env } = {}) {
  const key = await createTestSigningKey({ keyId: "gateway-key" });
  const other = await createTestSigningKey({ keyId: "entry-only-key" });
  const base = await createPolicyArtifact(bundled, {
    signingKey: key,
    publisherKeys: [key.keyRecord, other.keyRecord],
  });
  const policy = { ...base, revision: bundledRevision, bundleKeys: [key.keyId] };
  const values = {};
  let failing = false;
  const kv = {
    async get(name) {
      if (failing && name === KEY) throw new Error("kv down");
      return values[name] ?? null;
    },
  };
  const clock = createClock();
  const quota = createQuotaNamespace({
    USER_RPM: "1000",
    USER_BURST: "1000",
    HOST_RPM: "1000",
    HOST_BURST: "1000",
  });
  const isolate = (overrides = {}) =>
    createHarness({
      clock,
      kv,
      policy,
      quotaNamespace: quota.namespace,
      env: { HEALTH_TOKEN: "t", ...env, ...overrides.env },
      ...(overrides.policy ? { policy: overrides.policy } : {}),
    });
  const bundle = async (revision, entries, fields = {}, signingKey = key) => {
    const artifact = await createPolicyArtifact(entries, { signingKey: key });
    const unsigned = {
      policyVersion: 1,
      minimumClientVersion: 2,
      channel: "stable",
      revision,
      keyId: signingKey.keyId,
      entries: artifact.entries,
      ...fields,
    };
    return JSON.stringify(await signPolicyBundle(unsigned, signer(signingKey)));
  };
  return {
    key,
    other,
    policy,
    values,
    clock,
    quota,
    isolate,
    bundle,
    failKv: (value) => (failing = value),
  };
}

/** Counts signature checks while `run` works; each one costs Worker CPU. */
async function countVerifies(run) {
  const { subtle } = crypto;
  const real = subtle.verify;
  let count = 0;
  subtle.verify = function verify(algorithm, ...rest) {
    if ((algorithm.name ?? algorithm) === "Ed25519") count += 1;
    return real.call(this, algorithm, ...rest);
  };
  try {
    await run();
  } finally {
    subtle.verify = real;
  }
  return count;
}

async function ask(harness, url, identity = {}) {
  const id = new URL(url).hostname.split(".")[0];
  const response = await harness.gateway.handle(
    targetRequest(
      url,
      harness.token,
      {},
      { providerId: id, version: "1.0.0", operation: "search", ...identity },
    ),
  );
  const body = await response.json();
  return response.status === 200 ? 200 : `${response.status} ${body.error}`;
}

const health = async (harness) =>
  (await (await harness.gateway.handle(healthRequest("t"))).json()).policy;

test("a signed newer bundle opens a new source without a deploy, within a minute", async () => {
  const s = await setup();
  const isolate = await s.isolate();
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  s.clock.advance(59_000);
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  s.clock.advance(1_000);
  assert.equal(await ask(isolate, BETA), 200);
  assert.deepEqual(await health(isolate), {
    channel: "stable",
    origin: "bundle",
    revision: 6,
    rejected: null,
  });
});

test("without a bundle, or with KV down, the deployed policy decides", async () => {
  const s = await setup();
  assert.equal(await ask(await s.isolate(), ALPHA), 200);
  s.failKv(true);
  const isolate = await s.isolate();
  assert.equal(await ask(isolate, ALPHA), 200);
  assert.equal((await health(isolate)).rejected, "kv_unavailable");
});

test("no refused bundle opens its host, and each says why", async () => {
  const s = await setup();
  const both = [entry("alpha"), entry("beta")];
  const good = JSON.parse(await s.bundle(6, both));
  const stranger = await createTestSigningKey({ keyId: "gateway-key" });
  const { signature: _signature, ...unsigned } = good;
  const cases = [
    ["malformed", "{not json"],
    ["malformed", "[]"],
    ["malformed", "[".repeat(100_000)],
    ["too_large", JSON.stringify({ ...good, note: "x".repeat(600_000) })],
    ["fields", JSON.stringify({ ...good, extra: 1 })],
    ["fields", JSON.stringify({ ...good, publisherKeys: [stranger.keyRecord] })],
    ["fields", JSON.stringify(unsigned)],
    ["signature_invalid", JSON.stringify({ ...good, revision: 7 })],
    ["signature_invalid", JSON.stringify({ ...good, revokedKeys: [] })],
    ["signature_invalid", await s.bundle(6, both, {}, stranger)],
    ["key_not_allowed", await s.bundle(6, both, {}, s.other)],
    ["key_not_allowed", await s.bundle(6, both, { keyId: "nobody" })],
    ["channel", await s.bundle(6, both, { channel: "nightly" })],
    ["older", await s.bundle(5, both)],
    ["older", await s.bundle(4, both)],
    ["fields", await s.bundle(6.5, both)],
    ["policy_version", await s.bundle(6, both, { policyVersion: 2 })],
  ];
  for (const [reason, raw] of cases) {
    s.values[KEY] = raw;
    const isolate = await s.isolate();
    const label = `${reason}: ${raw.slice(0, 60)}`;
    assert.equal(await ask(isolate, BETA), "403 plan_not_found", label);
    assert.equal(await ask(isolate, ALPHA), 200, label);
    assert.equal(upstreamCalls(isolate.calls, "beta.example").length, 0, label);
    assert.equal((await health(isolate)).rejected, reason, label);
  }
});

test("a removed source stays closed when the bundle goes missing, bad, old or unreadable", async () => {
  const s = await setup({ bundled: [entry("alpha"), entry("beta")] });
  const older = await s.bundle(6, [entry("alpha"), entry("beta")]);
  s.values[KEY] = await s.bundle(7, [entry("alpha")]);
  const warm = await s.isolate();
  assert.equal(await ask(warm, BETA), "403 plan_not_found");

  const breakages = {
    missing: () => delete s.values[KEY],
    bad: () => (s.values[KEY] = "{"),
    older: () => (s.values[KEY] = older),
    unreadable: () => s.failKv(true),
  };
  for (const [label, breakIt] of Object.entries(breakages)) {
    s.failKv(false);
    breakIt();
    s.clock.advance(61_000);
    s.quota.restart();
    for (const isolate of [warm, await s.isolate()]) {
      assert.equal(await ask(isolate, BETA), "403 plan_not_found", label);
      assert.equal(await ask(isolate, ALPHA), 200, label);
      assert.equal((await health(isolate)).revision, 7, label);
    }
  }
});

test("the same revision with other content is refused", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(6, [entry("alpha")]);
  await ask(await s.isolate(), ALPHA);
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  const isolate = await s.isolate();
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  assert.equal((await health(isolate)).rejected, "older");
});

test("a bundle the deploy already contains is not reported, and is checked once", async () => {
  const s = await setup({ bundledRevision: 6, bundled: [entry("alpha"), entry("beta")] });
  // Published after the deploy, so never saved.
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  const isolate = await s.isolate();
  assert.equal(await ask(isolate, ALPHA), 200);
  assert.deepEqual(await health(isolate), {
    channel: "stable",
    origin: "deployed",
    revision: 6,
    rejected: null,
  });
  s.clock.advance(61_000);
  assert.equal(await countVerifies(() => ask(isolate, ALPHA)), 0);
});

test("the saved bundle is not reported when a deploy has caught up with it", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  assert.equal(await ask(await s.isolate(), BETA), 200);
  const isolate = await s.isolate({ policy: { ...s.policy, revision: 6 } });
  assert.equal(await ask(isolate, ALPHA), 200);
  const { origin, rejected } = await health(isolate);
  assert.deepEqual({ origin, rejected }, { origin: "deployed", rejected: null });
});

test("a refused bundle is checked once and still reported", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(4, [entry("alpha"), entry("beta")]);
  const isolate = await s.isolate();
  await ask(isolate, ALPHA);
  s.clock.advance(61_000);
  assert.equal(await countVerifies(() => ask(isolate, ALPHA)), 0);
  assert.equal((await health(isolate)).rejected, "older");
});

test("a key that is not valid yet is tried again, not remembered as refused", async () => {
  const s = await setup();
  const next = await createTestSigningKey({ keyId: "next-key" });
  const validFrom = new Date(s.clock.now() + 30_000).toISOString();
  const policy = {
    ...s.policy,
    publisherKeys: [...s.policy.publisherKeys, { ...next.keyRecord, validFrom }],
    bundleKeys: [next.keyId],
  };
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")], {}, next);
  const isolate = await s.isolate({ policy });
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  assert.equal((await health(isolate)).rejected, "key_not_yet_valid");
  s.clock.advance(61_000);
  assert.equal(await ask(isolate, BETA), 200);
});

test("a request checks the bundle and its own source's entries, not every source", async () => {
  const s = await setup();
  const others = Array.from({ length: 10 }, (_, index) => entry(`other${index}`));
  const forged = JSON.parse(await s.bundle(6, [entry("alpha"), entry("beta"), ...others]));
  // The entry signature still counts, although the bundle's own signature covers the entry.
  forged.entries[1].signature = forged.entries[0].signature;
  const { signature: _signature, ...unsigned } = forged;
  s.values[KEY] = JSON.stringify(await signPolicyBundle(unsigned, signer(s.key)));
  const isolate = await s.isolate();
  assert.equal(await countVerifies(() => ask(isolate, ALPHA)), 2);
  s.clock.advance(61_000);
  assert.equal(await countVerifies(() => ask(isolate, ALPHA)), 0);
  assert.equal(await ask(isolate, BETA), "503 plan_verification_failed");
  const report = await (await isolate.gateway.handle(healthRequest("t"))).json();
  assert.equal(report.policyEntries, 11);
});

test("a deploy with a newer policy wins over the saved bundle", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  assert.equal(await ask(await s.isolate(), BETA), 200);
  const deployed = await s.isolate({ policy: { ...s.policy, revision: 7 } });
  assert.equal(await ask(deployed, BETA), "403 plan_not_found");
  assert.equal((await health(deployed)).origin, "deployed");
});

test("a new isolate that cannot read the saved bundle refuses instead of guessing", async () => {
  const s = await setup();
  const real = s.quota.namespace.get();
  const namespace = {
    idFromName: (name) => name,
    get: () => ({
      async fetch(request) {
        const { action } = await request.clone().json();
        if (action.startsWith("policy")) return new Response("down", { status: 500 });
        return real.fetch(request);
      },
    }),
  };
  const isolate = await createHarness({
    clock: s.clock,
    policy: s.policy,
    quotaNamespace: namespace,
  });
  assert.equal(await ask(isolate, ALPHA), "503 policy_unavailable");
  assert.equal(upstreamCalls(isolate.calls, "alpha.example").length, 0);
});

test("a bundle's revocations add to the deployed ones and never undo them", async () => {
  const s = await setup();
  const digest = (await createPolicyArtifact([entry("beta")], { signingKey: s.key })).entries[0]
    .digest;
  const policy = { ...s.policy, revokedDigests: [digest] };
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")], { revokedDigests: [] });
  const isolate = await s.isolate({ policy });
  assert.equal(await ask(isolate, ALPHA), 200);
  assert.equal(await ask(isolate, BETA), "503 plan_verification_failed");
});

test("a key revoked by the accepted bundle cannot sign the next one", async () => {
  const s = await setup();
  const policy = { ...s.policy, bundleKeys: [s.key.keyId, s.other.keyId] };
  const isolateWith = () => s.isolate({ policy });
  s.values[KEY] = await s.bundle(6, [entry("alpha")], { revokedKeys: [s.other.keyId] });
  assert.equal(await ask(await isolateWith(), ALPHA), 200);
  s.values[KEY] = await s.bundle(7, [entry("alpha"), entry("beta")], {}, s.other);
  const isolate = await isolateWith();
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  assert.equal((await health(isolate)).rejected, "key_revoked");
});

test("retiring a leaked key in a deploy drops its saved bundle, however high its revision", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(9_000_000, [entry("alpha"), entry("beta")]);
  assert.equal(await ask(await s.isolate(), BETA), 200);

  const next = await createTestSigningKey({ keyId: "gateway-key-2" });
  const base = await createPolicyArtifact([entry("alpha")], { signingKey: next });
  const policy = {
    ...base,
    revision: 6,
    publisherKeys: [{ ...s.key.keyRecord, status: "revoked" }, next.keyRecord],
    bundleKeys: [next.keyId],
  };
  const isolate = await s.isolate({ policy });
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  assert.equal(await ask(isolate, ALPHA), 200);

  const artifact = await createPolicyArtifact([entry("alpha"), entry("gamma")], {
    signingKey: next,
  });
  const { policyVersion, minimumClientVersion, entries } = artifact;
  s.values[KEY] = JSON.stringify(
    await signPolicyBundle(
      {
        policyVersion,
        minimumClientVersion,
        channel: "stable",
        revision: 7,
        keyId: next.keyId,
        entries,
      },
      signer(next),
    ),
  );
  assert.equal(await ask(await s.isolate({ policy }), "https://gamma.example/search?q=x"), 200);
});

test("a saved bundle whose key has only expired closes the gateway until a new one is signed", async () => {
  const s = await setup({ bundled: [entry("alpha"), entry("beta")] });
  s.values[KEY] = await s.bundle(6, [entry("alpha")]);
  assert.equal(await ask(await s.isolate(), ALPHA), 200);
  const validUntil = new Date(s.clock.now() - 1).toISOString();
  const policy = { ...s.policy, publisherKeys: [{ ...s.key.keyRecord, validUntil }] };
  assert.equal(await ask(await s.isolate({ policy }), BETA), "503 policy_unavailable");
});

test("two versions of one source are served side by side, each by its own plan", async () => {
  const s = await setup();
  const versions = [entry("alpha"), entry("alpha", 2, "1.1.0", "alpha.example", "/v2/search")];
  s.values[KEY] = await s.bundle(6, versions);
  const isolate = await s.isolate();
  const v2 = "https://alpha.example/v2/search?q=x";
  assert.equal(await ask(isolate, ALPHA), 200);
  assert.equal(await ask(isolate, v2, { version: "1.1.0" }), 200);
  assert.equal(await ask(isolate, v2), "403 plan_denied");
  assert.equal(await ask(isolate, ALPHA, { version: "1.1.0" }), "403 plan_denied");
  for (const revision of [1, 2]) {
    const found = await isolate.gateway.handle(
      new Request(`https://gateway.test/registry/alpha/${revision}`),
    );
    assert.equal(found.status, 200);
  }
});

test("a correctly signed entry for a private host is still refused", async () => {
  const s = await setup();
  const hosts = ["127.0.0.1", "10.0.0.8", "169.254.169.254", "localhost", "*.com"];
  s.values[KEY] = await s.bundle(6, [
    entry("alpha"),
    ...hosts.map((host, index) => entry(`private${index}`, 1, "1.0.0", host)),
  ]);
  const isolate = await s.isolate();
  assert.equal(await ask(isolate, ALPHA), 200);
  for (const [index, host] of hosts.entries()) {
    const url = `https://${host.replace("*", "x")}/search?q=x`;
    const answer = await ask(isolate, url, { providerId: `private${index}` });
    assert.match(String(answer), /blocked_address|plan_verification_failed/, host);
  }
});

test("a nightly Worker takes only nightly bundles", async () => {
  const s = await setup({ env: { GATEWAY_CHANNEL: "nightly" } });
  const both = [entry("alpha"), entry("beta")];
  s.values[KEY] = await s.bundle(6, both);
  assert.equal(await ask(await s.isolate(), BETA), "403 plan_not_found");
  s.values[KEY] = await s.bundle(6, both, { channel: "nightly" });
  assert.equal(await ask(await s.isolate(), BETA), 200);
  // A typo must not make a prod Worker accept nightly bundles.
  const typo = await s.isolate({ env: { GATEWAY_CHANNEL: "Nightly " } });
  assert.equal((await health(typo)).channel, "stable");
});

test("a deployed policy that names no bundle key ignores KV", async () => {
  const s = await setup();
  const { bundleKeys: _bundleKeys, ...policy } = s.policy;
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  const isolate = await s.isolate({ policy });
  assert.equal(await ask(isolate, BETA), "403 plan_not_found");
  assert.equal((await health(isolate)).rejected, "key_not_allowed");
});

test("emergency stops still win over a bundle", async () => {
  const s = await setup();
  s.values[KEY] = await s.bundle(6, [entry("alpha"), entry("beta")]);
  s.values["disabled-providers"] = '["beta"]';
  assert.equal(await ask(await s.isolate(), BETA), "404 not_available");
});
