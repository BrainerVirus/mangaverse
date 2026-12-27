/**
 * S13 publisher signatures for the gateway policy artifact, /registry signed
 * descriptor and trust lifecycle. Independent RFC 8032 known-answer vector plus
 * tamper matrix, revoked keys/digests, signed key rotation and env trust-root
 * injection. All test keys are generated at runtime (throwaway, never shipped).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import policyArtifact from "../policy.json" with { type: "json" };
import { createPolicyRegistry } from "../src/policy-artifact.ts";
import {
  descriptorSigningBytes,
  descriptorSigningText,
  keyRotationSigningBytes,
  parseTrustRoot,
  verifyEd25519Bytes,
  verifyEd25519Signature,
  verifyGatewayDescriptor,
} from "../src/signatures.ts";
import {
  createHarness,
  createPolicyArtifact,
  createTestSigningKey,
  targetRequest,
  upstreamCalls,
} from "./harness.mjs";

const NOW = Date.parse("2026-12-15T00:00:00.000Z");
const SEARCH = "https://api.mangadex.org/manga?limit=1&includes[]=cover_art&contentRating[]=safe";

function hexToBase64Url(hex) {
  return Buffer.from(hex, "hex").toString("base64url");
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

async function descriptorDigest(document) {
  const { documentDigest } = await import("../src/canonical.ts");
  return documentDigest(document);
}

async function summaryFor(artifact, options) {
  return createPolicyRegistry(artifact, options).summary();
}

test("Ed25519 WebCrypto verification matches independent RFC 8032 vectors", async () => {
  const publicKey = hexToBase64Url(
    "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
  );
  const signature = hexToBase64Url(
    "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  );
  const verified = await verifyEd25519Signature({
    publicKey,
    signature,
    message: new Uint8Array(),
  });
  assert.deepEqual(verified, { ok: true, valid: true });
  const tampered = await verifyEd25519Bytes(publicKey, signature, new TextEncoder().encode("x"));
  assert.deepEqual(tampered, { ok: true, valid: false });
});

test("committed policy is signed, verifies against its owner public key, and the client trust root pins the same key", async () => {
  const root = parseTrustRoot({
    formatVersion: 1,
    keys: policyArtifact.publisherKeys,
    revokedKeys: policyArtifact.revokedKeys,
    revokedDigests: policyArtifact.revokedDigests,
  });
  assert.equal(root.ok, true);
  const key = root.value.keys[0];
  assert.equal(key.keyId, "mangaverse-slice13-reference");
  assert.equal(key.status, "active");
  const entry = policyArtifact.entries[0];
  assert.equal(entry.publisherId, key.publisherId);
  assert.equal(entry.keyId, key.keyId);
  const verified = await verifyGatewayDescriptor(
    {
      formatVersion: 2,
      descriptorType: "gateway",
      publisherId: entry.publisherId,
      providerId: entry.providerId,
      version: entry.version,
      revision: entry.revision,
      keyId: entry.keyId,
      digest: entry.digest,
      signature: entry.signature,
    },
    root.value,
    NOW,
  );
  assert.equal(verified.ok, true, verified.ok ? "" : verified.reason);

  const clientTrustSource = readFileSync(
    new URL("../../packages/extensions/src/core/catalog-trust.ts", import.meta.url),
    "utf8",
  );
  for (const pubKey of root.value.keys) {
    assert.ok(clientTrustSource.includes(pubKey.keyId), `missing ${pubKey.keyId} in catalog-trust`);
    assert.ok(
      clientTrustSource.includes(pubKey.publicKey),
      `missing publicKey for ${pubKey.keyId} in catalog-trust`,
    );
  }

  const signedEntries = policyArtifact.entries.filter(
    (policyEntry) => policyEntry.signature !== undefined,
  );
  for (const policyEntry of signedEntries) {
    const entryVerified = await verifyGatewayDescriptor(
      {
        formatVersion: 2,
        descriptorType: "gateway",
        publisherId: policyEntry.publisherId,
        providerId: policyEntry.providerId,
        version: policyEntry.version,
        revision: policyEntry.revision,
        keyId: policyEntry.keyId,
        digest: policyEntry.digest,
        signature: policyEntry.signature,
      },
      root.value,
      NOW,
    );
    assert.equal(
      entryVerified.ok,
      true,
      `${policyEntry.providerId}: ${entryVerified.ok ? "" : entryVerified.reason}`,
    );
  }

  const signedGateway = {
    formatVersion: 2,
    descriptorType: "gateway",
    publisherId: entry.publisherId,
    providerId: entry.providerId,
    version: entry.version,
    revision: entry.revision,
    keyId: entry.keyId,
    digest: entry.digest,
    signature: entry.signature,
  };
  const signingText = descriptorSigningText(signedGateway);
  assert.ok(signingText.startsWith("mangaverse.descriptor.v2\n"));
  const signingHash = await crypto.subtle.digest("SHA-256", descriptorSigningBytes(signedGateway));
  assert.equal(
    Buffer.from(signingHash).toString("hex"),
    "215541c11ef743bb9d3ff76e6fbce02b0468f62baa02c75f3c723ccfbb53f539",
  );

  const summary = await createPolicyRegistry({
    ...policyArtifact,
    entries: signedEntries,
  }).summary();
  assert.equal(summary.failures, 0);
  assert.equal(summary.entries.length, 5);
  assert.equal(summary.entries[0].signature, entry.signature);
  assert.equal(summary.entries[0].publisherId, entry.publisherId);
});

test("every committed entry is either signed by an authorized key or a clean CI-signed draft", async () => {
  const usable = ["mangaverse-slice13-reference", ...policyArtifact.bundleKeys];
  const bad = [];
  for (const policyEntry of policyArtifact.entries) {
    const hasAnySigField =
      policyEntry.signature !== undefined ||
      policyEntry.publisherId !== undefined ||
      policyEntry.keyId !== undefined;
    if (hasAnySigField) {
      if (
        !policyEntry.signature ||
        !policyEntry.publisherId ||
        !usable.includes(policyEntry.keyId)
      ) {
        bad.push(`${policyEntry.providerId}@${policyEntry.version}: invalid signing metadata`);
      }
      continue;
    }
    const computed = await descriptorDigest(policyEntry.document);
    if (computed !== policyEntry.digest) {
      bad.push(`${policyEntry.providerId}@${policyEntry.version}: draft digest mismatch`);
    }
  }
  assert.deepEqual(
    bad,
    [],
    "signed entries must use an authorized key and CI draft entries must carry no partial signature fields",
  );
  // Every entry (including CI drafts) compiles cleanly once signed into a PolicyBundle.
  const ciKey = await createTestSigningKey();
  const ciBundle = await createPolicyArtifact(
    policyArtifact.entries.map(({ publisherId: _p, keyId: _k, signature: _s, ...rest }) => rest),
    { signingKey: ciKey },
  );
  const ciSummary = await summaryFor(ciBundle, { nowMs: NOW });
  assert.equal(ciSummary.failures, 0);
  assert.equal(ciSummary.entries.length, policyArtifact.entries.length);
});

test("gateway policy compilation refuses unsigned, tampered, swapped, key-substituted and revoked entries closed", async () => {
  const document = policyArtifact.entries[0].document;
  const digest = await descriptorDigest(document);
  const key = await createTestSigningKey();
  const baseArtifact = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
    ],
    { signingKey: key },
  );
  const baseRegistry = createPolicyRegistry(baseArtifact, { nowMs: NOW });
  assert.equal((await baseRegistry.summary()).entries.length, 1);

  const unsigned = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
    ],
    { signingKey: key, signatures: false },
  );
  const unsignedRegistry = createPolicyRegistry(unsigned, { nowMs: NOW });
  const unsignedSummary = await unsignedRegistry.summary();
  assert.equal(unsignedSummary.entries.length, 0);
  assert.ok(unsignedSummary.failures > 0);
  const unsignedEval = await unsignedRegistry.evaluate({
    providerId: "mangadex",
    version: "0.1.3",
    digest,
    operation: "search",
    intent: { url: SEARCH, method: "GET" },
    nowMs: NOW,
  });
  assert.equal(unsignedEval.ok, false);
  assert.equal(unsignedEval.status, 503);
  assert.equal(unsignedEval.error, "plan_verification_failed");
  const unsignedHarness = await createHarness({
    policy: unsigned,
    handler: () => jsonResponse({ ok: true }),
  });
  const unsignedResponse = await unsignedHarness.gateway.handle(
    targetRequest(
      SEARCH,
      unsignedHarness.token,
      {},
      { providerId: "mangadex", version: "0.1.3", digest, operation: "search" },
    ),
  );
  assert.equal(unsignedResponse.status, 503);
  assert.equal((await unsignedResponse.json()).error, "plan_verification_failed");
  assert.equal(upstreamCalls(unsignedHarness.calls, "api.mangadex.org").length, 0);

  const entry = baseArtifact.entries[0];
  const mutations = [
    { ...entry, digest: "f".repeat(64) },
    { ...entry, version: "9.9.9" },
    { ...entry, publisherId: "other-publisher" },
    { ...entry, keyId: "unknown-key" },
    {
      ...entry,
      signature: `${entry.signature.slice(0, 20)}${entry.signature[20] === "A" ? "B" : "A"}${entry.signature.slice(21)}`,
    },
    {
      ...entry,
      document: { ...document, domains: [...document.domains, "evil.example"] },
    },
  ];
  for (const tamperedEntry of mutations) {
    const tampered = {
      ...baseArtifact,
      entries: [tamperedEntry],
    };
    const summary = await summaryFor(tampered, { nowMs: NOW });
    assert.equal(summary.entries.length, 0);
    assert.ok(summary.failures > 0);
  }

  // Signature swap between two signed entries.
  const otherDocument = { ...document, id: "other", version: "1.0.0" };
  const otherPolicy = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
      {
        providerId: "other",
        version: "1.0.0",
        revision: 1,
        enabled: true,
        document: otherDocument,
      },
    ],
    { signingKey: key },
  );
  const swapped = {
    ...otherPolicy,
    entries: [
      { ...otherPolicy.entries[0], signature: otherPolicy.entries[1].signature },
      otherPolicy.entries[1],
    ],
  };
  const swappedSummary = await summaryFor(swapped, { nowMs: NOW });
  assert.equal(swappedSummary.entries.length, 1);
  assert.equal(swappedSummary.entries[0].providerId, "other");
  assert.ok(swappedSummary.failures > 0);

  // Unknown key id in an otherwise valid artifact.
  const unknownKey = {
    ...baseArtifact,
    entries: [{ ...entry, keyId: "missing-key" }],
  };
  assert.equal((await summaryFor(unknownKey, { nowMs: NOW })).entries.length, 0);

  // Revoked key (status and explicit revokedKeys) and revoked digest.
  const revokedStatus = {
    ...baseArtifact,
    publisherKeys: baseArtifact.publisherKeys.map((record) => ({
      ...record,
      status: "revoked",
    })),
  };
  assert.equal((await summaryFor(revokedStatus, { nowMs: NOW })).entries.length, 0);
  assert.equal(
    (await summaryFor({ ...baseArtifact, revokedKeys: [key.keyId] }, { nowMs: NOW })).entries
      .length,
    0,
  );
  assert.equal(
    (await summaryFor({ ...baseArtifact, revokedDigests: [digest] }, { nowMs: NOW })).entries
      .length,
    0,
  );
  // Expired key validity.
  const expiredKey = {
    ...baseArtifact,
    publisherKeys: baseArtifact.publisherKeys.map((record) => ({
      ...record,
      validUntil: "2026-01-01T00:00:00.000Z",
    })),
  };
  assert.equal((await summaryFor(expiredKey, { nowMs: NOW })).entries.length, 0);
});

test("signed key rotation by the previous trusted key verifies; forged or revoked chains fail closed", async () => {
  const oldKey = await createTestSigningKey({
    keyId: "old-key",
    publisherId: "test-publisher",
  });
  const newKey = await createTestSigningKey({
    keyId: "new-key",
    publisherId: "test-publisher",
  });
  const statement = {
    formatVersion: 1,
    descriptorType: "key-rotation",
    publisherId: "test-publisher",
    previousKeyId: oldKey.keyId,
    nextKeyId: newKey.keyId,
    nextPublicKey: newKey.publicKey,
  };
  const rotationSignature = Buffer.from(
    new Uint8Array(
      await crypto.subtle.sign(
        { name: "Ed25519" },
        oldKey.privateKey,
        keyRotationSigningBytes(statement),
      ),
    ),
  ).toString("base64url");
  const rotatedNew = {
    ...newKey.keyRecord,
    rotatedFrom: { keyId: oldKey.keyId, signature: rotationSignature },
  };
  const document = policyArtifact.entries[0].document;
  const digest = await descriptorDigest(document);
  const artifact = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
    ],
    {
      signingKey: newKey,
      publisherKeys: [oldKey.keyRecord, rotatedNew],
    },
  );
  const summary = await summaryFor(artifact, { nowMs: NOW });
  assert.equal(
    summary.entries.length,
    1,
    JSON.stringify(
      await createPolicyRegistry(artifact, { nowMs: NOW }).evaluate({
        providerId: "mangadex",
        version: "0.1.3",
        digest,
        operation: "search",
        intent: { url: SEARCH, method: "GET" },
        nowMs: NOW,
      }),
    ),
  );

  const forged = {
    ...artifact,
    publisherKeys: [
      oldKey.keyRecord,
      {
        ...rotatedNew,
        rotatedFrom: {
          keyId: oldKey.keyId,
          signature: Buffer.from(new Uint8Array(64).fill(9)).toString("base64url"),
        },
      },
    ],
  };
  assert.equal((await summaryFor(forged, { nowMs: NOW })).entries.length, 0);

  const revokedPrevious = {
    ...artifact,
    publisherKeys: [{ ...oldKey.keyRecord, status: "revoked" }, rotatedNew],
  };
  assert.equal((await summaryFor(revokedPrevious, { nowMs: NOW })).entries.length, 0);
});

test("gateway env trust-root injection adds an owner key and malformed env fails closed with zero upstream calls", async () => {
  const key = await createTestSigningKey();
  const document = policyArtifact.entries[0].document;
  const digest = await descriptorDigest(document);
  const artifactWithoutKeys = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
    ],
    { signingKey: key, publisherKeys: [] },
  );
  assert.equal((await summaryFor(artifactWithoutKeys, { nowMs: Date.now() })).entries.length, 0);

  const injected = await createPolicyRegistry(artifactWithoutKeys, {
    trustRootOverride: JSON.stringify({ publisherKeys: [key.keyRecord] }),
    nowMs: Date.now(),
  });
  assert.equal((await injected.summary()).entries.length, 1);
  assert.equal((await injected.summary()).failures, 0);

  const harness = await createHarness({
    policy: artifactWithoutKeys,
    env: { GATEWAY_TRUST_ROOT: JSON.stringify({ publisherKeys: [key.keyRecord] }) },
    handler: () => jsonResponse({ ok: true }),
  });
  const allowed = await harness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/manga?limit=1",
      harness.token,
      {},
      {
        providerId: "mangadex",
        version: "0.1.3",
        digest,
        operation: "search",
      },
    ),
  );
  assert.equal(allowed.status, 200);
  assert.ok(upstreamCalls(harness.calls, "api.mangadex.org").length > 0);

  const badHarness = await createHarness({
    policy: artifactWithoutKeys,
    env: { GATEWAY_TRUST_ROOT: "{not json" },
    handler: () => jsonResponse({ ok: true }),
  });
  const refused = await badHarness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/manga?limit=1",
      badHarness.token,
      {},
      {
        providerId: "mangadex",
        version: "0.1.3",
        digest,
        operation: "search",
      },
    ),
  );
  assert.equal(refused.status, 503);
  assert.equal((await refused.json()).error, "policy_unavailable");
  assert.equal(upstreamCalls(badHarness.calls, "api.mangadex.org").length, 0);
});

test("trust-root parsing is strict at every level: unknown fields, typos and private material fail closed as policy_unavailable with zero bundled fallback", async () => {
  const key = await createTestSigningKey();
  const document = policyArtifact.entries[0].document;
  const digest = await descriptorDigest(document);
  const artifactWithoutKeys = await createPolicyArtifact(
    [
      {
        providerId: "mangadex",
        version: "0.1.3",
        revision: 1,
        digest,
        enabled: true,
        document,
      },
    ],
    { signingKey: key, publisherKeys: [] },
  );
  const evaluateRefusal = async (artifact, options) => {
    const registry = createPolicyRegistry(artifact, options);
    const summary = await registry.summary();
    const evaluation = await registry.evaluate({
      providerId: "mangadex",
      version: "0.1.3",
      digest,
      operation: "search",
      intent: { url: SEARCH, method: "GET" },
      nowMs: NOW,
    });
    return { summary, evaluation };
  };
  const privateB64 = Buffer.from(new Uint8Array(32).fill(7)).toString("base64url");
  const privatePem =
    "-----BEGIN PRIVATE KEY-----\\nMC4CAQAwBQYDK2VwBCIEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\\n-----END PRIVATE KEY-----";
  const validKey = key.keyRecord;
  const validOverride = {
    publisherKeys: [validKey],
    revokedKeys: [],
    revokedDigests: [],
  };
  const malformedOverrideCases = [
    ["invalid json", "{not json"],
    ["not an object", JSON.stringify("trust")],
    ["null", JSON.stringify(null)],
    ["wrong formatVersion", JSON.stringify({ formatVersion: 2, keys: [validKey] })],
    ["missing keys", JSON.stringify({ formatVersion: 1 })],
    ["keys not array", JSON.stringify({ formatVersion: 1, keys: validKey })],
    [
      "too many keys",
      JSON.stringify({ formatVersion: 1, keys: Array.from({ length: 65 }, () => validKey) }),
    ],
    ["key not object", JSON.stringify({ formatVersion: 1, keys: ["key"] })],
    [
      "key missing publisher",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, publisherId: undefined }] }),
    ],
    [
      "key bad algorithm",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, algorithm: "ES256" }] }),
    ],
    [
      "key bad publicKey",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, publicKey: "short" }] }),
    ],
    [
      "key bad status",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, status: "retired" }] }),
    ],
    [
      "key bad validFrom",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, validFrom: "not-a-date" }] }),
    ],
    [
      "key bad validUntil",
      JSON.stringify({ formatVersion: 1, keys: [{ ...validKey, validUntil: "not-a-date" }] }),
    ],
    [
      "key bad rotatedFrom",
      JSON.stringify({
        formatVersion: 1,
        keys: [{ ...validKey, rotatedFrom: { keyId: "old", signature: "bad" } }],
      }),
    ],
    ["revokedKeys not array", JSON.stringify({ formatVersion: 1, keys: [], revokedKeys: "key" })],
    [
      "revokedDigests, bad digest",
      JSON.stringify({ formatVersion: 1, keys: [], revokedDigests: ["bad"] }),
    ],
    [
      "key record privateKey b64url",
      JSON.stringify({ publisherKeys: [{ ...validKey, privateKey: privateB64 }] }),
    ],
    [
      "key record privateKey PEM",
      JSON.stringify({ publisherKeys: [{ ...validKey, privateKey: privatePem }] }),
    ],
    ["key record extra secret", JSON.stringify({ publisherKeys: [{ ...validKey, secret: "x" }] })],
    ["key record extra seed", JSON.stringify({ publisherKeys: [{ ...validKey, seed: "x" }] })],
    [
      "key record rotatedFrom extra",
      JSON.stringify({
        publisherKeys: [
          {
            ...validKey,
            rotatedFrom: {
              keyId: "old",
              signature: Buffer.from(new Uint8Array(64)).toString("base64url"),
              privateKey: privateB64,
            },
          },
        ],
      }),
    ],
    ["top-level privateKey b64url", JSON.stringify({ ...validOverride, privateKey: privateB64 })],
    ["top-level privateKey PEM", JSON.stringify({ ...validOverride, privateKey: privatePem })],
    ["top-level unknown secret", JSON.stringify({ ...validOverride, secret: "x" })],
    [
      "singular revokedDigest typo wrapper",
      JSON.stringify({ ...validOverride, revokedDigest: "a".repeat(64) }),
    ],
    [
      "singular revokedDigest typo trust root",
      JSON.stringify({ formatVersion: 1, keys: [validKey], revokedDigest: "a".repeat(64) }),
    ],
    ["wrapper formatVersion extra", JSON.stringify({ ...validOverride, formatVersion: 1 })],
  ];
  for (const [label, override] of malformedOverrideCases) {
    const { summary, evaluation } = await evaluateRefusal(artifactWithoutKeys, {
      trustRootOverride: override,
      nowMs: NOW,
    });
    assert.equal(summary.entries.length, 0, label);
    assert.ok(summary.failures > 0, label);
    assert.equal(evaluation.ok, false, label);
    assert.equal(evaluation.status, 503, label);
    assert.equal(evaluation.error, "policy_unavailable", label);
  }

  // Direct object overrides apply the same strict key-record and top-level rules.
  for (const override of [
    { publisherKeys: [{ ...validKey, privateKey: privateB64 }] },
    { ...validOverride, privateKey: privateB64 },
    { ...validOverride, revokedDigest: "a".repeat(64) },
  ]) {
    const { summary, evaluation } = await evaluateRefusal(artifactWithoutKeys, {
      trustRootOverride: override,
      nowMs: NOW,
    });
    assert.equal(summary.entries.length, 0);
    assert.equal(evaluation.error, "policy_unavailable");
  }

  // Legitimate env keys + revocations only still load and evaluate.
  const legitimate = await evaluateRefusal(artifactWithoutKeys, {
    trustRootOverride: JSON.stringify(validOverride),
    nowMs: NOW,
  });
  assert.equal(legitimate.summary.entries.length, 1);
  assert.equal(legitimate.summary.failures, 0);
  assert.equal(legitimate.evaluation.ok, true);
  const revokedOnly = await evaluateRefusal(artifactWithoutKeys, {
    trustRootOverride: JSON.stringify({
      publisherKeys: [validKey],
      revokedKeys: [],
      revokedDigests: ["b".repeat(64)],
    }),
    nowMs: NOW,
  });
  assert.equal(revokedOnly.summary.entries.length, 1);
  assert.equal(revokedOnly.summary.failures, 0);

  // Committed policy.json key records use the same strict parser.
  const policyWithKeyPrivate = {
    ...policyArtifact,
    publisherKeys: [{ ...policyArtifact.publisherKeys[0], privateKey: privateB64 }],
  };
  const committedKeyRefusal = await evaluateRefusal(policyWithKeyPrivate, { nowMs: NOW });
  assert.equal(committedKeyRefusal.summary.entries.length, 0);
  assert.equal(committedKeyRefusal.evaluation.error, "policy_unavailable");

  const policyWithTopPrivate = { ...policyArtifact, privateKey: privateB64 };
  const committedTopRefusal = await evaluateRefusal(policyWithTopPrivate, { nowMs: NOW });
  assert.equal(committedTopRefusal.summary.entries.length, 0);
  assert.equal(committedTopRefusal.evaluation.error, "policy_unavailable");

  const badEnvHarness = await createHarness({
    env: {
      GATEWAY_TRUST_ROOT: JSON.stringify({
        publisherKeys: [{ ...key.keyRecord, privateKey: privateB64 }],
      }),
    },
    handler: () => jsonResponse({ ok: true }),
  });
  const badEnvResponse = await badEnvHarness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/manga?limit=1",
      badEnvHarness.token,
      {},
      { providerId: "mangadex", version: "0.1.3", operation: "search" },
    ),
  );
  assert.equal(badEnvResponse.status, 503);
  assert.equal((await badEnvResponse.json()).error, "policy_unavailable");
  assert.equal(upstreamCalls(badEnvHarness.calls, "api.mangadex.org").length, 0);
});

test("the fixed /registry route serves a signed gateway descriptor whose signature verifies end to end", async () => {
  const harness = await createHarness({ handler: () => jsonResponse({ ok: true }) });
  const response = await harness.gateway.handle(
    new Request("https://gateway.test/registry/mangadex/1"),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.signedDescriptor);
  assert.equal(body.signedDescriptor.formatVersion, 2);
  assert.equal(body.signedDescriptor.descriptorType, "gateway");
  assert.equal(body.entry.publisherId, policyArtifact.entries[0].publisherId);
  assert.equal(body.entry.keyId, policyArtifact.entries[0].keyId);
  assert.equal(body.entry.signature, policyArtifact.entries[0].signature);

  const root = parseTrustRoot({
    formatVersion: 1,
    keys: policyArtifact.publisherKeys,
    revokedKeys: policyArtifact.revokedKeys,
    revokedDigests: policyArtifact.revokedDigests,
  });
  assert.equal(root.ok, true);
  const verified = await verifyGatewayDescriptor(body.signedDescriptor, root.value, NOW);
  assert.equal(verified.ok, true, verified.ok ? "" : verified.reason);

  const text = descriptorSigningText(body.signedDescriptor);
  const signature = body.signedDescriptor.signature;
  const bytes = descriptorSigningBytes(body.signedDescriptor);
  assert.ok(text.startsWith("mangaverse.descriptor.v2\n"));
  assert.equal(
    (
      await verifyEd25519Bytes(
        body.signedDescriptor.publisherId && root.value.keys[0].publicKey,
        signature,
        bytes,
      )
    ).valid,
    true,
  );

  const tampered = { ...body.signedDescriptor, digest: "0".repeat(64) };
  const refused = await verifyGatewayDescriptor(tampered, root.value, NOW);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "signature_invalid");
});
