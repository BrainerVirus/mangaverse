/**
 * Local test harness for the gateway Worker. No network, no Cloudflare account:
 * a fake `fetch` answers JWKS, the PostgREST account marker and the upstream
 * hosts, and the tests mint a real ES256 token with Node's WebCrypto so the
 * signature path is exercised for real. Quotas share one in-memory Durable
 * Object (the same class production binds), so a test can point two gateway
 * instances at it and model two isolates.
 */
import { documentDigest } from "../src/canonical.ts";
import { createGateway } from "../src/gateway.ts";
import { QuotaDurableObject } from "../src/quota-do.ts";
import { descriptorSigningBytes } from "../src/signatures.ts";

export const SUPABASE = "https://project.test";
export const KID = "test-key";
export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
export const POLICY_PROVIDER = "mangadex";
export const POLICY_VERSION = "0.1.3";

function base64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

/** One P-256 key pair plus the public JWKS document Supabase would serve. */
export async function createKeys(kid = KID) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    jwks: [{ ...jwk, kid, alg: "ES256", use: "sig" }],
  };
}

/** Mints a real signed token; the header alg defaults to ES256. */
export async function mintToken(keys, options = {}) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = { alg: options.alg ?? "ES256", kid: options.kid ?? KID, typ: "JWT" };
  const payload = {
    sub: options.sub ?? USER_ID,
    session_id: options.session_id ?? options.sid ?? "sess-test-0001",
    role: "authenticated",
    aud: options.aud ?? "authenticated",
    iss: options.iss ?? `${SUPABASE}/auth/v1`,
    iat: options.iat ?? nowSeconds,
    exp: options.exp ?? nowSeconds + 3600,
  };
  if (options.noSessionId === true) delete payload.session_id;
  const encodedHeader = base64Url(new TextEncoder().encode(JSON.stringify(header)));
  const encodedPayload = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(signature)}`;
}

export function createFakeFetch(options) {
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (url === `${SUPABASE}/auth/v1/.well-known/jwks.json`) {
      return new Response(JSON.stringify({ keys: options.jwks }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/rpc/session_state`)) {
      if (options.sessionState === "unreachable") throw new TypeError("fetch failed");
      if (typeof options.sessionState === "number") {
        return new Response(JSON.stringify({ message: "error" }), {
          status: options.sessionState,
          headers: { "content-type": "application/json" },
        });
      }
      const status = typeof options.sessionState === "string" ? options.sessionState : "active";
      return new Response(JSON.stringify({ status, required: options.sessionRequired ?? false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/accounts`)) {
      if (options.invited === "unreachable") throw new TypeError("fetch failed");
      if (options.invited === "unauthorized") {
        return new Response(JSON.stringify({ message: "JWT expired" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      }
      const rows = options.invited === false ? [] : [{ user_id: USER_ID }];
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (options.handler !== undefined) {
      return options.handler(url, init);
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchImpl, calls };
}

/** Throwaway Ed25519 key generated at test runtime; never committed or shipped. */
export async function createTestSigningKey(options = {}) {
  const keyId = options.keyId ?? "test-key-1";
  const publisherId = options.publisherId ?? "test-publisher";
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return {
    keyId,
    publisherId,
    privateKey: pair.privateKey,
    publicKey: Buffer.from(raw).toString("base64url"),
    keyRecord: {
      keyId,
      publisherId,
      algorithm: "Ed25519",
      publicKey: Buffer.from(raw).toString("base64url"),
      status: "active",
    },
  };
}

/** Signs one gateway signed-descriptor payload with a runtime test key. */
export async function signGatewayDescriptor(descriptor, signingKey) {
  const bytes = descriptorSigningBytes(descriptor);
  const signature = await crypto.subtle.sign({ name: "Ed25519" }, signingKey.privateKey, bytes);
  return Buffer.from(new Uint8Array(signature)).toString("base64url");
}

/** Builds a reviewable signed policy artifact for custom plan cases. */
export async function createPolicyArtifact(entries, options = {}) {
  const signingKey = options.signingKey ?? (await createTestSigningKey());
  const normalized = [];
  for (const entry of entries) {
    const digest = entry.digest ?? (await documentDigest(entry.document));
    const publisherId = entry.publisherId ?? signingKey.publisherId;
    const keyId = entry.keyId ?? signingKey.keyId;
    let normalizedEntry = { ...entry, digest };
    if (options.signatures !== false && entry.signature === undefined) {
      const signature = await signGatewayDescriptor(
        {
          formatVersion: 2,
          descriptorType: "gateway",
          publisherId,
          providerId: entry.providerId,
          version: entry.version,
          revision: entry.revision,
          keyId,
          digest,
        },
        signingKey,
      );
      normalizedEntry = { ...normalizedEntry, publisherId, keyId, signature };
    }
    normalized.push(normalizedEntry);
  }
  return {
    policyVersion: 1,
    minimumClientVersion: options.minimumClientVersion ?? 2,
    publisherKeys: options.publisherKeys ?? [signingKey.keyRecord],
    ...(options.revokedKeys !== undefined ? { revokedKeys: options.revokedKeys } : {}),
    ...(options.revokedDigests !== undefined ? { revokedDigests: options.revokedDigests } : {}),
    entries: normalized,
  };
}

export function createClock(start = 1_780_000_000_000) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
    set(value) {
      current = value;
    },
  };
}

function memoryStorage() {
  const values = new Map();
  return {
    async get(key) {
      return values.get(key);
    },
    async put(key, value) {
      values.set(key, value);
    },
  };
}

/**
 * One shared in-memory Durable Object namespace. `restart()` reuses the same
 * storage with a fresh object, which models an eviction without losing counters.
 */
export function createQuotaNamespace(env, storage = memoryStorage()) {
  let object = new QuotaDurableObject({ storage }, env);
  const stub = {
    fetch(request) {
      return object.fetch(request);
    },
  };
  const namespace = {
    idFromName(name) {
      return name;
    },
    get() {
      return stub;
    },
  };
  return {
    namespace,
    restart() {
      object = new QuotaDurableObject({ storage }, env);
    },
  };
}

export async function createHarness(options) {
  const keys = await createKeys(options.kid ?? KID);
  const clock = options.clock ?? createClock();
  const fakeOptions = {
    jwks: keys.jwks,
    invited: options.invited,
    sessionState: options.sessionState,
    sessionRequired: options.sessionRequired,
    handler: options.handler,
  };
  const fake = createFakeFetch(fakeOptions);
  const logs = [];
  const env = {
    SUPABASE_URL: SUPABASE,
    SUPABASE_ANON_KEY: "test-anon-key",
    // Limit tests assert the decision itself; hold tests opt back in.
    QUOTA_HOLD_MS: "0",
    ...(options.env ?? {}),
  };
  const quota =
    options.quota === null
      ? undefined
      : (options.quotaNamespace ?? createQuotaNamespace(env, options.quotaStorage).namespace);
  const kv = options.kv === null ? undefined : (options.kv ?? kvStub({}));
  const gateway = createGateway(
    {
      ...env,
      ...(kv !== undefined ? { GATEWAY_KV: kv } : {}),
      ...(quota !== undefined ? { GATEWAY_QUOTA: quota } : {}),
    },
    {
      fetchImpl: fake.fetchImpl,
      now: clock.now,
      ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
      ...(options.policy !== undefined ? { policy: options.policy } : {}),
      ...(options.cacheApi !== undefined ? { cacheApi: options.cacheApi } : {}),
      log: (event) => logs.push(event),
    },
  );
  const baseExp = Math.floor(clock.now() / 1000) + 3600;
  const token = await mintToken(keys, { sub: USER_ID, exp: baseExp });
  const otherToken = await mintToken(keys, { sub: OTHER_USER_ID, exp: baseExp });
  return { gateway, keys, clock, fake, fakeOptions, calls: fake.calls, logs, token, otherToken };
}

/** Builds one reviewed gateway request URL with the S14 plan identity. */
export function targetUrl(target, identity = {}, extra = {}) {
  const url = new URL("https://gateway.test/fetch");
  const providerId = identity.providerId ?? POLICY_PROVIDER;
  if (identity.legacy !== true) {
    url.searchParams.set("provider", providerId);
    const version = identity.version ?? POLICY_VERSION;
    if (version !== null) url.searchParams.set("version", version);
    if (identity.operation !== undefined) url.searchParams.set("operation", identity.operation);
    if (identity.digest !== undefined) url.searchParams.set("digest", identity.digest);
    if (identity.headersParam !== undefined) {
      url.searchParams.set("headers", JSON.stringify(identity.headersParam));
    }
  }
  for (const [name, value] of Object.entries(extra)) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  url.searchParams.set("url", target);
  return url.toString();
}

export function targetRequest(target, token, init = {}, identity = {}) {
  const headers = new Headers(init.headers ?? {});
  if (token !== undefined && token !== null) headers.set("authorization", `Bearer ${token}`);
  return new Request(targetUrl(target, identity), { ...init, headers });
}

export function healthRequest(token) {
  return new Request("https://gateway.test/health", {
    headers: token === undefined ? {} : { "x-health-token": token },
  });
}

export function kvStub(values) {
  return {
    async get(key) {
      return values[key] ?? null;
    },
  };
}

/** How many of the recorded calls reached `host` (auth calls excluded). */
export function upstreamCalls(calls, host) {
  return calls.filter((call) => {
    try {
      return new URL(call.url).hostname === host;
    } catch {
      return false;
    }
  });
}
