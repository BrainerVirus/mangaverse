/**
 * Security hunt probes (#501). Every case here is one registry row in
 * docs/security-audit.md (ids GW-*). The assertions pin the behaviour observed
 * on 2026-12-09; an open finding's repro was `skip`ped until its fix landed and
 * is now a required assertion (e.g. GW-JWT-27 / SEC-GW-1, fixed in #516).
 */
import assert from "node:assert/strict";
import test from "node:test";

import { ALLOWED_HOSTS } from "../src/allowlist.ts";
import { blockedHostname } from "../src/gateway.ts";
import { hostMatches, isBlockedIpAddress, parseTargetUrl } from "../src/policy.ts";
import { parseRetryAfter, readPositiveInt } from "../src/limits.ts";
import { createKillSwitch } from "../src/kill-switch.ts";
import {
  createClock,
  createHarness,
  createKeys,
  createPolicyArtifact,
  createQuotaNamespace,
  kvStub,
  mintToken,
  SUPABASE,
  targetRequest,
  targetUrl,
  upstreamCalls,
  USER_ID,
} from "./harness.mjs";
import { createGateway } from "../src/gateway.ts";

const MANGADEX = "https://api.mangadex.org/manga";

/** [id, raw URL, expected: "refused:<reason>" | "allow" | "deny"] */
const URL_CASES = [
  ["GW-URL-01", "https://api.mangadex.org./x", "allow"],
  ["GW-URL-02", "https://api.mangadex.org../x", "allow"],
  ["GW-URL-03", "https://API.MangaDex.ORG/x", "allow"],
  ["GW-URL-04", "https://api.mangadex.org%2e/x", "allow"],
  ["GW-URL-05", "https://xn--pi-7ka.mangadex.org/", "deny"],
  ["GW-URL-06", "https://аpi.mangadex.org/", "deny"],
  ["GW-URL-07", "https://api。mangadex.org/", "allow"],
  ["GW-URL-08", "https://api．mangadex．org/", "allow"],
  ["GW-URL-09", "https://user@api.mangadex.org/", "refused:credentials"],
  ["GW-URL-10", "https://:@api.mangadex.org/", "allow"],
  ["GW-URL-11", "https://api.mangadex.org@evil.com/", "refused:credentials"],
  ["GW-URL-12", "https://evil.com#@api.mangadex.org/", "deny"],
  ["GW-URL-13", "https://evil.com\\@api.mangadex.org/", "deny"],
  ["GW-URL-14", "https://evil.com?.api.mangadex.org", "deny"],
  ["GW-URL-15", "https://api.mangadex.org#frag", "allow"],
  ["GW-URL-16", "https://0177.0.0.1/", "refused:blocked_host"],
  ["GW-URL-17", "https://0x7f.0.0.1/", "refused:blocked_host"],
  ["GW-URL-18", "https://127.1/", "refused:blocked_host"],
  ["GW-URL-19", "https://017700000001/", "refused:blocked_host"],
  ["GW-URL-20", "https://127.0.0.1./", "refused:blocked_host"],
  ["GW-URL-21", "https://[::ffff:7f00:1]/", "refused:blocked_host"],
  ["GW-URL-22", "https://[::ffff:a9fe:a9fe]/", "refused:blocked_host"],
  ["GW-URL-23", "https://[64:ff9b::a9fe:a9fe]/", "refused:blocked_host"],
  ["GW-URL-24", "https://[::127.0.0.1]/", "refused:blocked_host"],
  ["GW-URL-25", "https://[0:0:0:0:0:ffff:127.0.0.1]/", "refused:blocked_host"],
  ["GW-URL-26", "https://[::]/", "refused:blocked_host"],
  ["GW-URL-27", "https://[fd00::1]/", "refused:blocked_host"],
  // Not on the IP blocklist, but an IP literal can never match the host allowlist.
  ["GW-URL-28", "https://[::ffff:0:7f00:1]/", "deny"],
  ["GW-URL-29", "https://[2002:7f00:1::]/", "deny"],
  ["GW-URL-30", "https://[64:ff9b:1::7f00:1]/", "deny"],
  ["GW-URL-31", "https://[fec0::1]/", "deny"],
  ["GW-URL-32", "https://[2001:db8::1]/", "deny"],
  ["GW-URL-33", "https://[::ffff:10.0.0.1%25eth0]/", "refused:malformed"],
  ["GW-URL-34", "https://localhost.localdomain/", "deny"],
  ["GW-URL-35", "https://LOCALHOST/", "refused:blocked_host"],
  ["GW-URL-36", "https://127.0.0.1.nip.io/", "deny"],
  ["GW-URL-37", "https://metadata.google.internal./", "refused:blocked_host"],
  ["GW-URL-38", "https://metadata/", "deny"],
  ["GW-URL-39", "https://192.0.2.1/", "deny"],
  ["GW-URL-40", "https://240.0.0.1/", "refused:blocked_host"],
  ["GW-URL-41", "https://255.255.255.255/", "refused:blocked_host"],
  ["GW-URL-42", "https://100.100.100.200/", "refused:blocked_host"],
  ["GW-URL-43", "https://[::ffff:100.64.0.1]/", "refused:blocked_host"],
  ["GW-URL-44", "https://x.mangadex.network/", "allow"],
  ["GW-URL-45", "https://mangadex.network/", "deny"],
  ["GW-URL-46", "https://.mangadex.network/", "allow"],
  ["GW-URL-47", "https://a.b.mangadex.network/", "allow"],
  ["GW-URL-48", "https://evilmangadex.network/", "deny"],
  ["GW-URL-49", "https://x.mangadex.network.evil.com/", "deny"],
  ["GW-URL-50", "https://api.mangadex.org:22/", "allow"],
  ["GW-URL-51", "https://api.mangadex.org:65536/", "refused:malformed"],
  ["GW-URL-52", "HTTPS://api.mangadex.org/", "allow"],
  ["GW-URL-53", "https:api.mangadex.org/x", "allow"],
  ["GW-URL-54", "https:\\\\api.mangadex.org/x", "allow"],
  ["GW-URL-55", " https://api.mangadex.org/", "allow"],
  ["GW-URL-56", "https://api.mangadex\n.org/", "allow"],
  ["GW-URL-57", "https://api.mangadex.org/\r\nX-Injected: 1", "allow"],
  ["GW-URL-58", "ws://api.mangadex.org/", "refused:protocol"],
  ["GW-URL-59", "data:text/html,hi", "refused:protocol"],
  ["GW-URL-60", "javascript:alert(1)", "refused:protocol"],
  ["GW-URL-61", "blob:https://api.mangadex.org/x", "refused:protocol"],
  ["GW-URL-62", "ftp://api.mangadex.org/", "refused:protocol"],
  ["GW-URL-63", "http://api.mangadex.org/", "refused:protocol"],
  ["GW-URL-64", "https://comick.dev/", "deny"],
  ["GW-URL-65", "https://api.comick.dev.evil.com/", "deny"],
  ["GW-URL-66", "https://meo.comick.pictures/", "deny"],
  ["GW-URL-67", "https://uploads.mangadex.org/", "allow"],
  ["GW-URL-68", "not a url", "refused:malformed"],
  ["GW-URL-69", "https://", "refused:malformed"],
  ["GW-URL-70", "https://[::ffff:192.168.1.1]/", "refused:blocked_host"],
];

for (const [id, raw, expected] of URL_CASES) {
  test(`${id} target URL ${JSON.stringify(raw)} -> ${expected}`, () => {
    const parsed = parseTargetUrl(raw);
    if (expected.startsWith("refused:")) {
      assert.equal(parsed.ok, false);
      assert.equal(parsed.reason, expected.slice("refused:".length));
      return;
    }
    assert.equal(parsed.ok, true);
    assert.equal(hostMatches(ALLOWED_HOSTS, parsed.value.host), expected === "allow");
  });
}

test("GW-URL-71 CRLF in a target path is percent-encoded, never a raw header line", () => {
  const parsed = parseTargetUrl("https://api.mangadex.org/\r\nX-Injected: 1");
  assert.equal(parsed.ok, true);
  assert.doesNotMatch(parsed.value.url.href, /[\r\n]/);
});

test("GW-URL-72 the 'extra trailing dot' and leading-dot hosts cannot resolve to another host", () => {
  // Both match the allowlist but name the same (or an unresolvable) DNS name; DNS refuses
  // an empty label, so no other host is reachable through them.
  assert.equal(
    parseTargetUrl("https://api.mangadex.org../").value.url.hostname,
    "api.mangadex.org..",
  );
  assert.equal(
    parseTargetUrl("https://.mangadex.network/").value.url.hostname,
    ".mangadex.network",
  );
});

test("GW-IP-01 blocklist gaps are IPv6 embeddings the host allowlist already refuses", () => {
  for (const address of ["::ffff:0:7f00:1", "2002:7f00:1::", "64:ff9b:1::7f00:1", "fec0::1"]) {
    assert.equal(isBlockedIpAddress(address), false, address);
  }
});

test("GW-FIX-01 blockedHostname is callable (it referenced an unimported function)", () => {
  assert.equal(blockedHostname("127.0.0.1"), true);
  assert.equal(blockedHostname("api.mangadex.org"), false);
});

// --- JWT verification edges -------------------------------------------------

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function sign(keys, header, payload) {
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    new TextEncoder().encode(input),
  );
  return `${input}.${Buffer.from(signature).toString("base64url")}`;
}

async function statusFor(harness, token, headers) {
  const init = headers === undefined ? {} : { headers };
  const response = await harness.gateway.handle(targetRequest(MANGADEX, token, init));
  return response.status;
}

test("GW-JWT-01..08 header tampering is refused before any key lookup", async () => {
  const harness = await createHarness({});
  const [, payload, signature] = harness.token.split(".");
  const cases = [
    ["GW-JWT-01 alg none, empty signature", `${b64({ alg: "none", kid: "test-key" })}.${payload}.`],
    [
      "GW-JWT-02 alg none, real signature",
      `${b64({ alg: "none", kid: "test-key" })}.${payload}.${signature}`,
    ],
    [
      "GW-JWT-03 HS256 confusion",
      `${b64({ alg: "HS256", kid: "test-key" })}.${payload}.${signature}`,
    ],
    [
      "GW-JWT-04 lowercase es256",
      `${b64({ alg: "es256", kid: "test-key" })}.${payload}.${signature}`,
    ],
    ["GW-JWT-05 unknown kid", `${b64({ alg: "ES256", kid: "other" })}.${payload}.${signature}`],
    ["GW-JWT-06 kid array", `${b64({ alg: "ES256", kid: ["test-key"] })}.${payload}.${signature}`],
    [
      "GW-JWT-07 jku injection",
      `${b64({ alg: "ES256", kid: "test-key", jku: "https://evil/j" })}.${payload}.${signature}`,
    ],
    ["GW-JWT-08 four segments", `${harness.token}.x`],
  ];
  for (const [label, token] of cases) {
    assert.equal(await statusFor(harness, token), 401, label);
  }
  // No JWKS fetch for an attacker-chosen jku: only the project JWKS URL was ever called.
  for (const call of harness.calls) {
    assert.ok(call.url.startsWith(SUPABASE), call.url);
  }
});

test("GW-JWT-09..20 claim edges with a valid signature", async () => {
  const harness = await createHarness({});
  const now = Math.floor(harness.clock.now() / 1000);
  const base = {
    sub: USER_ID,
    role: "authenticated",
    aud: "authenticated",
    iss: `${SUPABASE}/auth/v1`,
    iat: now,
    exp: now + 3600,
  };
  const header = { alg: "ES256", kid: "test-key", typ: "JWT" };
  const cases = [
    ["GW-JWT-09 exp as string", { exp: String(now + 3600) }, 401],
    ["GW-JWT-10 exp equal to now", { exp: now }, 401],
    ["GW-JWT-11 exp missing", { exp: undefined }, 401],
    ["GW-JWT-12 nbf 61s ahead", { nbf: now + 61 }, 401],
    ["GW-JWT-13 nbf 59s ahead (skew)", { nbf: now + 59 }, 200],
    ["GW-JWT-14 iss with trailing slash", { iss: `${SUPABASE}/auth/v1/` }, 401],
    ["GW-JWT-15 aud array containing authenticated", { aud: ["x", "authenticated"] }, 200],
    ["GW-JWT-16 aud wrong case", { aud: "Authenticated" }, 401],
    ["GW-JWT-17 empty sub", { sub: "" }, 401],
    ["GW-JWT-18 numeric sub", { sub: 123 }, 401],
    ["GW-JWT-19 aud anon", { aud: "anon" }, 401],
    ["GW-JWT-20 iss of another project", { iss: "https://other.test/auth/v1" }, 401],
  ];
  for (const [label, override, expected] of cases) {
    const token = await sign(harness.keys, header, { ...base, ...override });
    assert.equal(await statusFor(harness, token), expected, label);
  }
});

test("GW-JWT-21..24 authorization header parsing", async () => {
  const harness = await createHarness({});
  assert.equal(await statusFor(harness, null, { authorization: `bearer ${harness.token}` }), 200);
  assert.equal(await statusFor(harness, null, { authorization: `Bearer   ${harness.token}` }), 200);
  assert.equal(await statusFor(harness, null, { authorization: `Basic ${harness.token}` }), 401);
  assert.equal(await statusFor(harness, null, { authorization: "Bearer" }), 401);
});

test("GW-JWT-25 a token from another key pair with the same kid is refused", async () => {
  const harness = await createHarness({});
  const stranger = await createKeys("test-key");
  const forged = await mintToken(stranger, { exp: Math.floor(harness.clock.now() / 1000) + 600 });
  assert.equal(await statusFor(harness, forged), 401);
});

test("GW-JWT-26 a not-invited answer is cached per user for 30s, then re-asked", async () => {
  const harness = await createHarness({ invited: false });
  assert.equal(await statusFor(harness, harness.token), 403);
  assert.equal(await statusFor(harness, harness.token), 403);
  const accountCalls = () =>
    harness.calls.filter((c) => c.url.includes("/rest/v1/accounts")).length;
  assert.equal(accountCalls(), 1);
  harness.clock.advance(30_001);
  await statusFor(harness, harness.token);
  assert.equal(accountCalls(), 2);
});

/**
 * GW-JWT-27 / SEC-GW-1 (closed in #516): the imported CryptoKey used to be cached
 * per `kid` forever, so a signing key removed from the project JWKS (rotation, or
 * response to a compromise) kept verifying for the isolate's lifetime and a stolen
 * key was never actually revoked.
 *
 * The key cache now carries the `at` of the JWKS response that produced each key,
 * the same TTL/clock as the JWKS document (`deps.now()` / JWKS_CACHE_MS), so it is
 * re-imported from a fresh fetch once that document expires.
 *
 * Repro: mint with pair A (kid `kA`) and take a 200; a second token must not trigger
 * another JWKS fetch; swap the served JWKS to pair B (as rotation/revocation does);
 * advance past the 5-minute TTL; mint a pair-B token to force the refresh; replay
 * the pair-A token. It is refused with 401 because `kA` is no longer published.
 */
test("GW-JWT-27 a signing key removed from the JWKS stops verifying after the TTL", async () => {
  const keysA = await createKeys("kA");
  const keysB = await createKeys("kB");
  let jwks = keysA.jwks;
  let jwksFetches = 0;
  const clock = createClock();
  const fetchImpl = async (input) => {
    const url = String(input.url ?? input);
    if (url.endsWith("jwks.json")) {
      jwksFetches += 1;
      return new Response(JSON.stringify({ keys: jwks }));
    }
    if (url.includes("/rest/v1/rpc/session_state"))
      return new Response(JSON.stringify({ status: "active", required: false }));
    if (url.includes("/rest/v1/accounts"))
      return new Response(JSON.stringify([{ user_id: USER_ID }]));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const gateway = createGateway(
    {
      SUPABASE_URL: SUPABASE,
      SUPABASE_ANON_KEY: "k",
      GATEWAY_KV: kvStub({}),
      GATEWAY_QUOTA: createQuotaNamespace({}).namespace,
    },
    { fetchImpl, now: clock.now },
  );
  const exp = Math.floor(clock.now() / 1000) + 3600;
  const revoked = await mintToken(keysA, { kid: "kA", exp });
  // kA verifies while its JWKS document is fresh, and a repeat does not refetch it.
  assert.equal((await gateway.handle(targetRequest(MANGADEX, revoked))).status, 200);
  assert.equal(jwksFetches, 1);
  assert.equal((await gateway.handle(targetRequest(MANGADEX, revoked))).status, 200);
  assert.equal(jwksFetches, 1, "a cached key must not trigger another JWKS fetch within the TTL");

  jwks = keysB.jwks; // the project rotated and revoked kA
  clock.advance(6 * 60_000); // past the 5-minute JWKS cache
  assert.equal(
    (await gateway.handle(targetRequest(MANGADEX, await mintToken(keysB, { kid: "kB", exp }))))
      .status,
    200,
  );
  assert.equal(jwksFetches, 2, "the expired JWKS is refreshed exactly once");
  // Replaying the pair-A token now sees a fresh JWKS that no longer lists kA -> 401.
  assert.equal((await gateway.handle(targetRequest(MANGADEX, revoked))).status, 401);
});

// --- Gateway behaviour --------------------------------------------------------

test("GW-HTTP-01 /health requires the health token and reports only to its holder", async () => {
  const harness = await createHarness({ env: { HEALTH_TOKEN: "hunt-health-token" } });
  const anonymous = await harness.gateway.handle(new Request("https://gateway.test/health"));
  assert.equal(anonymous.status, 401);
  const anonymousBody = await anonymous.json();
  assert.equal(anonymousBody.budgetRemaining, undefined);
  const body = await (
    await harness.gateway.handle(
      new Request("https://gateway.test/health", {
        headers: { "x-health-token": "hunt-health-token" },
      }),
    )
  ).json();
  assert.equal(typeof body.budgetRemaining, "number");
  assert.equal(body.authConfigured, true);
  assert.equal(Object.keys(body).includes("SUPABASE_URL"), false);
});

test("GW-HTTP-02 CORS: the allowed origin is never reflected from the request", async () => {
  const harness = await createHarness({});
  const response = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, { headers: { origin: "https://evil.example" } }),
  );
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
});

test("GW-HTTP-03 GATEWAY_ORIGIN pins CORS to one exact origin", async () => {
  const harness = await createHarness({ env: { GATEWAY_ORIGIN: "https://app.example" } });
  const allowed = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, { headers: { origin: "https://app.example" } }),
  );
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://app.example");
  assert.equal(allowed.headers.get("vary"), "Origin");
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);
  const unlisted = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, { headers: { origin: "https://evil.example" } }),
  );
  assert.equal(unlisted.headers.get("access-control-allow-origin"), null);
  assert.equal(unlisted.headers.get("vary"), "Origin");
  const originless = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(originless.headers.get("access-control-allow-origin"), null);
});

test("GW-HTTP-04 upstream Set-Cookie and arbitrary headers are not passed through", async () => {
  const harness = await createHarness({
    handler: () =>
      new Response("x", {
        status: 200,
        headers: {
          "content-type": "text/plain",
          "set-cookie": "a=b",
          "access-control-allow-origin": "https://evil",
          "x-upstream-secret": "s",
        },
      }),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("x-upstream-secret"), null);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
});

test("GW-HTTP-05 client headers (cookie, authorization) never reach the upstream", async () => {
  const harness = await createHarness({});
  await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, {
      headers: { cookie: "c=1", "x-forwarded-for": "1.2.3.4" },
    }),
  );
  const [upstream] = upstreamCalls(harness.calls, "api.mangadex.org");
  assert.equal(upstream.headers.get("authorization"), null);
  assert.equal(upstream.headers.get("cookie"), null);
  assert.equal(upstream.headers.get("x-forwarded-for"), null);
});

test("GW-HTTP-06 only GET reaches the upstream; HEAD/PUT/DELETE are 405", async () => {
  const harness = await createHarness({});
  for (const method of ["HEAD", "PUT", "DELETE", "PATCH"]) {
    const response = await harness.gateway.handle(
      new Request(`https://gateway.test/fetch?url=${encodeURIComponent(MANGADEX)}`, {
        method,
        headers: { authorization: `Bearer ${harness.token}` },
      }),
    );
    assert.equal(response.status, 405, method);
  }
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("GW-HTTP-07 a duplicated url parameter uses the first value only", async () => {
  const harness = await createHarness({});
  const url = new URL(targetUrl(MANGADEX));
  url.searchParams.append("url", "https://evil.com/");
  const response = await harness.gateway.handle(
    new Request(url.toString(), {
      headers: { authorization: `Bearer ${harness.token}` },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(
    harness.calls.some((call) => call.url.includes("evil.com")),
    false,
  );
});

test("GW-HTTP-08 error oracle: refusal bodies differ by reason (documented, low value)", async () => {
  const harness = await createHarness({
    kv: kvStub({ "disabled-hosts": '["uploads.mangadex.org"]' }),
  });
  const off = await harness.gateway.handle(targetRequest("https://evil.com/", harness.token));
  const priv = await harness.gateway.handle(targetRequest("https://10.0.0.1/", harness.token));
  const killed = await harness.gateway.handle(
    targetRequest("https://uploads.mangadex.org/x", harness.token),
  );
  assert.deepEqual(
    [off.status, (await off.json()).error, priv.status, (await priv.json()).error, killed.status],
    [403, "plan_denied", 403, "blocked_address", 404],
  );
});

test("GW-HTTP-09 a redirect to a private literal on an allowlisted chain is refused, not followed", async () => {
  const harness = await createHarness({
    handler: (url) =>
      url.includes("api.mangadex.org")
        ? new Response(null, {
            status: 302,
            headers: { location: "https://169.254.169.254/latest" },
          })
        : new Response("leak"),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "blocked_address");
  assert.equal(
    harness.calls.some((call) => call.url.includes("169.254")),
    false,
  );
});

test("GW-HTTP-10 a protocol-relative redirect to an off-list host is refused", async () => {
  const harness = await createHarness({
    handler: (url) =>
      url.includes("api.mangadex.org")
        ? new Response(null, { status: 301, headers: { location: "//evil.com/x" } })
        : new Response("leak"),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
  assert.equal(
    harness.calls.some((call) => call.url.includes("evil.com")),
    false,
  );
});

test("GW-HTTP-11 a redirect carrying credentials is refused", async () => {
  const harness = await createHarness({
    handler: (url) =>
      url.includes("api.mangadex.org")
        ? new Response(null, {
            status: 302,
            headers: { location: "https://u:p@uploads.mangadex.org/" },
          })
        : new Response("x"),
  });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 403);
});

test("GW-HTTP-12 a 304/3xx without Location is a 502, not a passthrough", async () => {
  const harness = await createHarness({ handler: () => new Response(null, { status: 304 }) });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 502);
});

test("GW-HTTP-13 the per-user limit is keyed by the verified sub, not a client header", async () => {
  const harness = await createHarness({ env: { USER_RPM: "1" } });
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  const second = await harness.gateway.handle(
    targetRequest(MANGADEX, harness.token, { headers: { "x-user-id": "someone-else" } }),
  );
  assert.equal(second.status, 429);
});

test("GW-HTTP-14 an anonymous flood spends one shared daily unit per request, never a user's rate budget", async () => {
  const harness = await createHarness({
    env: { USER_RPM: "1", HEALTH_TOKEN: "hunt-health-token" },
  });
  const budgetRemaining = async () =>
    (
      await (
        await harness.gateway.handle(
          new Request("https://gateway.test/health", {
            headers: { "x-health-token": "hunt-health-token" },
          }),
        )
      ).json()
    ).budgetRemaining;
  const before = await budgetRemaining();
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, "x.y.z"))).status, 401);
  }
  // The anonymous flood never touched the verified caller's per-`sub` minute bucket.
  assert.equal((await harness.gateway.handle(targetRequest(MANGADEX, harness.token))).status, 200);
  // #500 counts every fetch invocation, refusals included, against the shared
  // Workers allowance: 5 anonymous 401s + 1 authenticated 200. Gated /health
  // reads spend none of it.
  assert.equal(before - (await budgetRemaining()), 6);
  // Only the authenticated request reached the provider.
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 1);
});

test("GW-HTTP-15 Retry-After from an upstream is clamped to one hour", () => {
  assert.equal(parseRetryAfter("999999999", 1), 3_600_000);
  // A signed or date-like value goes through Date.parse; a past date parks for 0 ms.
  assert.ok(parseRetryAfter("-5", 7) <= 3_600_000);
  assert.equal(parseRetryAfter("garbage", 7), 7);
  assert.equal(parseRetryAfter("Wed, 21 Oct 2099 07:28:00 GMT", 7), 3_600_000);
});

test("GW-HTTP-16 limit env values cannot be zero, negative or non-numeric", () => {
  assert.equal(readPositiveInt("0", 60), 60);
  assert.equal(readPositiveInt("-1", 60), 60);
  assert.equal(readPositiveInt("1e309", 60), 60);
  assert.equal(readPositiveInt("abc", 60), 60);
});

test("GW-KV-01 a malformed kill-switch JSON value disables nothing and does not throw", async () => {
  const kill = createKillSwitch({ GATEWAY_KV: kvStub({ "disabled-hosts": "[not json" }) });
  const state = await kill.read();
  assert.deepEqual(state.disabledHosts, []);
});

test("GW-KV-02 kill-switch user ids match case-insensitively", async () => {
  const kill = createKillSwitch({
    GATEWAY_KV: kvStub({ "disabled-users": `["${USER_ID.toUpperCase()}"]` }),
  });
  assert.equal(kill.isUserDisabled(await kill.read(), USER_ID), true);
});

test("GW-KV-03 a disabled user is refused before any upstream call", async () => {
  const harness = await createHarness({ kv: kvStub({ "disabled-users": `["${USER_ID}"]` }) });
  const response = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(response.status, 404);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);
});

test("GW-KV-04 an atomic per-user disabled-user key refuses only that user and fails closed on cold KV error", async () => {
  const harness = await createHarness({
    kv: kvStub({ [`disabled-user:${USER_ID}`]: "1" }),
  });
  const blocked = await harness.gateway.handle(targetRequest(MANGADEX, harness.token));
  assert.equal(blocked.status, 404);
  assert.equal(upstreamCalls(harness.calls, "api.mangadex.org").length, 0);

  const other = await harness.gateway.handle(targetRequest(MANGADEX, harness.otherToken));
  assert.equal(other.status, 200);

  // Cold per-user KV failure fails closed with 503 gateway_unavailable.
  const failing = await createHarness({
    kv: {
      async get(key) {
        if (key.startsWith("disabled-user:")) throw new Error("kv blip");
        return null;
      },
    },
  });
  const unavailable = await failing.gateway.handle(targetRequest(MANGADEX, failing.token));
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error, "gateway_unavailable");
  assert.equal(upstreamCalls(failing.calls, "api.mangadex.org").length, 0);
});

test("GW-HDR-01 a proxied body cannot run as a page on the gateway origin", async () => {
  const policy = await createPolicyArtifact([
    {
      providerId: "html-test",
      version: "1.0.0",
      revision: 1,
      enabled: true,
      document: {
        schemaVersion: 2,
        id: "html-test",
        version: "1.0.0",
        domains: ["api.mangadex.org"],
        operations: {
          search: {
            response: "html",
            contentTypes: ["text/html"],
            request: { method: "GET", url: "https://api.mangadex.org/manga" },
          },
        },
      },
    },
  ]);
  const harness = await createHarness({
    policy,
    handler: () =>
      new Response("<script>alert(1)</script>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  });
  const response = await harness.gateway.handle(
    targetRequest(
      "https://api.mangadex.org/manga",
      harness.token,
      {},
      { providerId: "html-test", version: "1.0.0", operation: "search" },
    ),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
});
