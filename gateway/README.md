# MangaVerse web gateway

A Cloudflare Worker that fetches reviewed provider destinations for the website.
MangaDex does not allow cross-origin API or image requests and requires other
sites to proxy them ([limitations](https://api.mangadex.org/docs/2-limitations/));
a static page with no server cannot read them. The Worker is an invite-only,
owner-policy-scoped GET gateway for the reviewed entries in `policy.json`.

Proposal references: §S14, §4 “Gateway v2”, §A.5 T4 (S14a). The desktop transport
(`apps/desktop/src/main/main-process-fetch.ts`) remains independent and does not
depend on this gateway.

```
browser ── local data ──▶ approved direct CORS (when allowed) ──▶ gateway /fetch ──▶ provider
                                     └── on CORS/403/opaque redirect     │
                                                                         ├─ JWT + session + account (S4/S5)
                                                                         ├─ compiled reviewed plan
                                                                         ├─ kill switch (KV)
                                                                         ├─ Durable Object quotas
                                                                         └─ SSRF + limits + bounds
```

The Worker only **fetches and returns bytes**. Recipes parse the response on the
device (spec W3), so provider logic stays shared with Electron and never runs on
the edge. Bodies are streamed and never stored.

## Routes

| Route                                                   | Auth                    | Purpose                                                                                                                      |
| ------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                           | `x-health-token` secret | Deploy check: auth/limiter config, policy entries/failures, minimum client version and remaining budget (404 without secret) |
| `GET /registry/<providerId>/<revision>`                 | none                    | Fixed registry lookup of one verified policy entry's public descriptor metadata; never an arbitrary URL proxy                |
| `GET /fetch?provider=&version=&digest=&operation=&url=` | Supabase JWT            | Fetch one destination inside that reviewed plan and stream it back                                                           |
| `OPTIONS *`                                             | none                    | CORS preflight (the browser sends `Authorization`)                                                                           |

The legacy permissive `/fetch?url=` form is **retired**: a request without a
`provider` is `403 plan_required` and zero upstream traffic is made. `/fetch`
also accepts an optional `headers` query parameter (JSON object of declared
claim headers) only for plan validation; the Worker never forwards extension
headers upstream. Gateway-owned headers stay fixed (`User-Agent`, `Accept`,
`Accept-Encoding`).

**Typed operations.** Callers that know the reviewed operation send
`operation=<search|detail|chapters|pages>`; the gateway selects that compiled
plan directly. A typed operation whose URL validates only under a different
plan is refused (`plan_denied`, zero upstream traffic) and never widened by
inference. Untyped legacy requests still use the deterministic first-validate
fallback over the provider's declared plans in order, fail closed when no plan
matches, and report a matching disabled plan as `route_disabled`.

`/fetch` responses pass the upstream status (2xx–4xx) and the safe headers
(`content-type`, `content-length`, `cache-control`, `etag`, `last-modified`).
Errors are JSON `{ error, ... }`:

| Status | `error`                                                                                                                                                        | When                                                                                              |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 400    | `bad_url`                                                                                                                                                      | missing/malformed/non-HTTPS/credential target URL                                                 |
| 401    | `unauthenticated`                                                                                                                                              | no/expired/forged token, wrong issuer/audience, Supabase rejects it                               |
| 403    | `not_invited`                                                                                                                                                  | valid token but no `sync.accounts` marker (never provisioned)                                     |
| 403    | `session_revoked`                                                                                                                                              | revoked / unregistered session after cutover                                                      |
| 403    | `plan_required`                                                                                                                                                | legacy request without a reviewed provider claim                                                  |
| 403    | `plan_not_found` / `plan_mismatch`                                                                                                                             | unknown provider/version/operation, forged digest, or digest not reviewed for that tuple          |
| 403    | `plan_denied` (`constraint`: url/origin/domain/path/query/header/language)                                                                                     | bounded target is outside the compiled reviewed plan                                              |
| 403    | `route_disabled`                                                                                                                                               | owner policy disabled/expired/not-yet-valid the provider or operation                             |
| 403    | `blocked_address` / `redirect_not_allowed`                                                                                                                     | private/loopback literal or a redirect outside reviewed edges/path/query/content                  |
| 404    | `not_available` (`scope`: provider/route/host)                                                                                                                 | KV emergency kill or disabled host/user/session                                                   |
| 405    | `method_not_allowed`                                                                                                                                           | not `GET` (or registry method)                                                                    |
| 429    | `rate_limited`                                                                                                                                                 | per-account minute/day or per-site bucket, or an upstream retry park (`scope: user_daily` at cap) |
| 502    | `upstream_error` / `upstream_timeout` / `body_too_large` / `too_many_redirects` / `content_type_not_allowed`                                                   | provider failed, timed out, or broke an approved bound                                            |
| 503    | `budget_reached`                                                                                                                                               | shared daily fetch budget is spent (resets at midnight UTC)                                       |
| 503    | `limiter_unavailable` / `gateway_unavailable` / `gateway_disabled` / `policy_unavailable` / `plan_verification_failed` / `not_configured` / `auth_unavailable` | fail-closed outage, kill or unverifiable policy; never passed through                             |

`Retry-After` accompanies 429 and budget stops; a budget stop also carries
`retryAfterSeconds`. The budget uses 503 because it is a service-wide stop, not
this client's rate. Per-account/per-site limits use 429.

## Auth (S4/S5, unchanged)

1. **Signature**: `Authorization: Bearer <jwt>`, ES256 only, verified against
   the project's JWKS at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`
   (cached five minutes; imported keys cached by `kid` and bounded by the JWKS
   TTL).
2. **Claims**: `exp` (exact), `nbf` (60 s skew), `iss` = `${SUPABASE_URL}/auth/v1`,
   `aud` includes `authenticated`, non-empty `sub`.
3. **Provisioned-account gate**: the same token must read its own `sync.accounts` row through
   PostgREST (`Accept-Profile: sync`, `apikey: SUPABASE_ANON_KEY`). RLS returns only the
   caller's row; an empty result is `403 not_invited`. The result is cached 30 s
   per isolate. Delete-user triggers remove the marker in the same transaction;
   a disabled-users KV entry gives an immediate cut.
4. **Revoked sessions (S5)**: admission is also checked against
   `sync.session_state()` for the token's `(sub, session_id)` pair. The cache key is
   `(issuer, sub, sid)`, never the user alone: a positive entry lasts at most 30 s,
   a denial (revoked / not invited / unregistered after the server cutover) only 5 s.
   A verifier outage or malformed answer is `503 auth_unavailable` — never fail-open.
   `403 session_revoked` is the refusal.

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are public values (the anon key is public
by design; RLS is the boundary). Never put a service-role key in the Worker.

## Owner policy artifact and plan compilation (S14a)

`policy.json` is the reviewable owner-controlled deployment file. Each entry
names `providerId`, `version`, `revision`, `digest`, `enabled`, optional
`validFrom`/`validUntil`, optional `disabledOperations`, and a reviewed
`document` descriptor. The document includes `domains`, `operations`
(`request.method: GET`, static HTTPS origin, path/query template, optional
declared header subset and v2 language mode), `resources` (cover/page
destinations with allowed origins, path templates and response content types),
`redirects` (explicit cross-origin edges with path templates and content types)
and bounded `limits` (`maxBytes`, `timeoutMs`, `maxRedirects`).

At startup the Worker compiles every entry with the same canonical SHA-256
digest definition as S9 (`@app/extensions-sdk` `recipe/canonical.ts`). An entry
whose digest does not match its reviewed document, whose document id/version
does not match the entry, or whose descriptor is structurally invalid is
dropped and `plan_verification_failed`/`policy_unavailable` fails closed. No
client field can add an origin, path, query name, header or language value: the
provider/version/digest/operation/url values only select a compiled plan, and
the URL and request intent are checked against that plan again at the boundary
before any outbound request.

Compiled checks:

- **GET only**; static/wildcard HTTPS origin with no credentials, non-default
  port, fragment, backslash, raw control/whitespace or query semicolon; path
  template with per-segment placeholder matching (encoded separators, dot
  segments and double-encoded traversal refused).
- **Query names and literal values** from the template, bounded repeated
  values; **header subset** from the reviewed operation (validated, never
  forwarded); **language mode/count** for v2 `one`/`repeated` and wire-code
  bounds.
- **Redirects**: every hop re-checks HTTPS, private/IP-literal hosts, declared
  domains, same-plan or explicit redirect edge, path template, no query and
  content type; credentials, cookies and caller headers are stripped/never sent,
  hops are bounded.
- **Resources**: cover/page origins must be declared domains (wildcards match
  subdomains only), with declared path templates and image content types.
- **Expiry/enablement**: disabled entries, `disabledOperations`, expired or
  not-yet-valid windows, and KV emergency provider/route kills all refuse closed
  with zero outbound traffic.

The reviewed document is the authority. Do not edit a descriptor without
recomputing its `digest` and reviewing the change; `gateway/test/plan.test.mjs`
pins the canonical digest and golden cases. `/registry/<providerId>/<revision>`
returns only the public metadata (identity, revision, digest, publisher id, key
id, signature, enabled state, operations/resources/domains), never the
descriptor body or an arbitrary URL. The response also carries
`signedDescriptor`, the exact canonical signing payload plus detached signature,
so clients can verify the gateway descriptor independently.

### Signed descriptors and publisher keys (S13)

Every policy entry must carry `publisherId`, `keyId` and `signature` (detached
Ed25519, base64url). Unsigned legacy entries are refused fail-closed
(`plan_verification_failed` / zero outbound traffic); invalid, swapped or
key-substituted signatures, an unknown key id, a revoked key or a revoked
digest are refused the same way. The signed payload is the
`mangaverse.descriptor.v2` domain prefix, a newline and the S9 canonical
document text (sorted keys, arrays in place) of:

```json
{
  "formatVersion": 2,
  "descriptorType": "gateway",
  "publisherId": "mangaverse",
  "providerId": "mangadex",
  "version": "0.1.3",
  "revision": 1,
  "keyId": "mangaverse-slice13-reference",
  "digest": "<sha256 of canonical reviewed document>"
}
```

The top-level owner policy carries the public trust root:

- `publisherKeys`: public keys only (`keyId`, `publisherId`,
  `algorithm: "Ed25519"`, raw 32-byte base64url `publicKey`, `status:
  "active" | "revoked"`, optional `validFrom`/`validUntil`, optional
  `rotatedFrom: { keyId, signature }`).
- `revokedKeys`: additional key-id denials.
- `revokedDigests`: digest denials (replayed/withdrawn content fails closed).

Key rotation is a `mangaverse.key-rotation.v1` canonical statement signed by
the previous trusted key; an invalid proof or a revoked key anywhere in the
chain fails closed. No private key material is ever committed or accepted by
the Worker: `gateway/policy.json` ships public keys and detached signatures
only. The committed MangaDex entry is signed by the `mangaverse-slice13-reference`
public key (`wxLvJ04ZMRNK568aFOSu2Py7lrzWr3sCO_-0smj1U9k`); its private half was
generated transiently for this slice and may be replaced by the owner key
ceremony without changing the Worker protocol.

A deployment can inject or override the owner public trust root without editing
the committed file: set `GATEWAY_TRUST_ROOT` (a JSON object with
`publisherKeys`, optional `revokedKeys`/`revokedDigests`, or `keys` in trust-root
shape) via `wrangler secret put GATEWAY_TRUST_ROOT` or a var. Same-`keyId`
records override committed ones and revocations union; malformed JSON or an
invalid trust root fails closed as `policy_unavailable`. The value contains
public keys only. Trust-root parsing is strict at every level (top-level trust
root, env wrapper, key records and `rotatedFrom`): unknown fields, typos such
as singular `revokedDigest`, and stray `privateKey`/`secret`/`seed` material
are rejected fail-closed with zero bundled fallback, matching the client
strict schema.

Ed25519 WebCrypto raw import/verify was verified in Node 25.9, workerd
2026-12-03 (`wrangler` 4.171.1; the gateway pins `wrangler@4.172.1`) and the
installed Playwright Chromium, Firefox and WebKit browsers (raw 32-byte public
key, 64-byte signature, verify true). When a runtime lacks it the gateway
refuses `crypto_unsupported` and the client refuses typed
`extensions.catalog.crypto_unsupported` rather than skipping verification.

## Quotas, limits and kill switch

| Control             | Default                                              | Where                                                                                                         |
| ------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Per-account rate    | 60/min                                               | `USER_RPM` var                                                                                                |
| Per-account day     | 10,000 / account (share of budget)                   | `USER_DAILY_BUDGET` var                                                                                       |
| Per-site rate       | 120/min per upstream host                            | `HOST_RPM` var                                                                                                |
| Shared daily budget | 100,000 (minus reserve)                              | `DAILY_BUDGET` var                                                                                            |
| Budget reserve      | 5,000 (5% of a small budget)                         | `DAILY_BUDGET_RESERVE` var; keeps revoke/health/operator room                                                 |
| Limiter timeout     | 5 s                                                  | `QUOTA_TIMEOUT_MS` var                                                                                        |
| Upstream 429 park   | `Retry-After` / `x-ratelimit-retry-after`, else 60 s | Durable Object state per endpoint class                                                                       |
| Upstream timeout    | 10 s (plan may lower)                                | `GATEWAY_TIMEOUT_MS` var                                                                                      |
| Response cap        | 8 MiB (plan may lower)                               | `GATEWAY_MAX_BYTES` var                                                                                       |
| Allowed origin      | `*`                                                  | `GATEWAY_ORIGIN` var: comma-separated exact http(s) origins (unset/empty is `*`; invalid entries fail closed) |

**Cross-isolate accounting.** The Worker binds one `GATEWAY_QUOTA` Durable
Object (`QuotaDurableObject`, SQLite-backed class in `wrangler.jsonc`). Every
account minute/daily counter, site minute bucket, endpoint park and shared
invocation count is decided in that one named object, which serializes its
turns and persists state; two isolates cannot both spend the last unit. A
missing binding, timeout, non-200 or malformed limiter answer refuses `503
limiter_unavailable`; there is no fallback to isolate-local counters. `/health`
reports `limiterAvailable`. The daily budget counts every fetch invocation,
preflights included, and stops at `DAILY_BUDGET - reserve` before the
platform allowance; `/health` itself never counts.

**Kill switch** (KV namespace bound as `GATEWAY_KV`, read at most every 30 s per
isolate; free KV allows 100,000 reads a day). KV is emergency deny/configuration
with known propagation, never a strict atomic counter:

| Key                  | Value                                                                                           | Effect                                     |
| -------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `disabled-gateway`   | `1`/`true` (anything except empty/`0`/`false`/`off`/`no`)                                       | `503 gateway_disabled`, zero outbound      |
| `disabled-hosts`     | JSON array or newline list of hosts/wildcards, e.g. `["api.mangadex.org","*.mangadex.network"]` | `404 not_available`, no outbound request   |
| `disabled-providers` | provider ids, `providerId@version` or `providerId#digest`                                       | `404 not_available` with `scope: provider` |
| `disabled-routes`    | the same tokens plus `:operation` (e.g. `mangadex:pages`, `mangadex@0.1.3:search`)              | `404 not_available` with `scope: route`    |
| `disabled-users`     | Supabase user ids (`sub`)                                                                       | `404 not_available` for that account       |
| `disabled-sessions`  | `sub:session_id` pairs (S5 emergency per-session kill)                                          | `404 not_available` for that session only  |

A failed KV refresh keeps the last good snapshot, so an applied takedown is not
invalidated by a transient KV error. A cold isolate with no successful read
yet fails closed (`503 gateway_unavailable`). `/health` stays independent so
monitoring can observe availability.

## Local development

Prerequisites: Node 22+ (this repo uses 25) and no Cloudflare account.

```sh
cd gateway
npx wrangler@4.172.1 dev \
  --var SUPABASE_URL:http://127.0.0.1:54321 \
  --var SUPABASE_ANON_KEY:<local anon key>
```

`checkout` ships the `GATEWAY_KV` and `GATEWAY_QUOTA` bindings in
`wrangler.jsonc`; `wrangler dev` creates the local DO from the migration entry
automatically. Or put the Supabase values in `gateway/.dev.vars` (gitignored).

Health check: `curl http://127.0.0.1:8787/health` with `x-health-token`.

## Tests

```sh
node --test gateway/test/*.test.mjs
```

Coverage includes plan compilation/digest golden cases, the server-side bypass
battery (encoded separators, ports, semicolons, fragments, undeclared
query/header/language, method), cross-provider/forged-ID refusal with zero
upstream fetch, quota cross-isolate races and storage restart, kill-switch and
enablement matrices, fail-closed KV/limiter/policy outages, the fixed registry
route, auth/session S5 bounds, redirects, caps, and health. The optional
real-workerd smoke test (`node gateway/test/wrangler-smoke.mjs`) boots
`wrangler dev` with the local DO/KV bindings and a Supabase stub.

## Deployment (live 2026-12-19)

The Worker is deployed at `https://mangaverse-gateway.cpincetti.workers.dev` (owner's Cloudflare
account, KV namespace `b13f835988f0417daf5ea498a15add34`, Durable Object migration `v1`). Secrets
`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `HEALTH_TOKEN` are set; on 2026-12-20 the Worker was redeployed
with the exact multi-origin CORS allowlist and `GATEWAY_ORIGIN` is
`https://mangaverse-web.vercel.app,https://mangaverse-web-nightly.vercel.app` (a comma-separated
allowlist of exact http(s) origins; update it if the site origin changes or a custom domain is added).
The Vercel projects have `GATEWAY_URL` set to
the Worker origin. The reviewed
`policy.json` (MangaDex 0.1.3 revision 1) is bundled in the deployed Worker; `/registry/mangadex/1`
returns 200 and a signed-in `/fetch` returns MangaDex results.

Redeploy after a gateway change with `npx wrangler@4.172.1 deploy` from `gateway/`. Reference steps:

1. `wrangler login` (or `CLOUDFLARE_API_TOKEN`).
2. Create the KV namespace (`wrangler kv namespace create GATEWAY_KV`) and
   replace the placeholder id in `wrangler.jsonc`. The `GATEWAY_QUOTA` Durable
   Object class binds through the checked-in migration (`new_sqlite_classes`,
   supported on the free plan); apply it on first deploy.
3. Set public project values with `wrangler secret put SUPABASE_URL` /
   `SUPABASE_ANON_KEY`, and a long random `HEALTH_TOKEN`.
4. Set `GATEWAY_ORIGIN` to the comma-separated exact http(s) website origins
   (not `*`, e.g. production plus nightly) and review `policy.json`
   entries/digests, keeping routes disabled until owner, proof and legal gates pass.
5. `wrangler deploy`.
6. Add the Worker URL as `GATEWAY_URL` to the web build environment.
7. Check `GET /health` with the token, `/registry/mangadex/1`, then one reviewed
   request with a real session token.

A takedown is a KV write, no deploy:
`npx wrangler kv key put --binding GATEWAY_KV disabled-routes '["mangadex:pages"]'`.

## Legal note (from the spec)

> The gateway fetches and transmits pages itself, which is the highest legal
> exposure in this product. Keep it private, and get legal advice before any
> public use.

Invite-only access, a reviewed owner policy, a GET-only boundary, a shared
rate/budget stop and a kill switch are the controls this code adds. They do not
replace advice.

## Client routing seam

`packages/platform/src/web.ts` keeps the gateway as a transport option:

- Requests go local data → direct → gateway (spec W4). The direct attempt stays
  first where the browser allows CORS; the gateway is used when the direct
  request fails with CORS/network error, answers 403, or hides a redirect.
- A provider is gateway-eligible only when its `ProviderNetworkRegistration`
  carries explicit `gateway: { version, digest? }` metadata (the bundled
  MangaDex registration from `provider-allowlist-sync` does). No hard-coded
  provider id is left in the adapter; `approvedForWeb` is ignored. The gateway
  independently verifies that identity against `policy.json`.
- Gateway requests carry only the Supabase bearer and the reviewed lookup keys;
  no provider credentials, cookies, extension headers or new client storage.
  Community recipes remain desktop-only on web and never reach the gateway.
- `preferGateway` is authoritative: a gateway refusal/outage never falls back to
  direct. A typed gateway refusal (`route_disabled`, `plan_*`, `gateway_disabled`,
  `limiter_unavailable`, `budget_reached`, ...) becomes
  `platform.gateway-refused` and is never retried direct. POST/HEAD to a
  gateway-eligible provider is refused before network (S14a is GET-only; S14b
  owns desktop transport v2).
- Session expiry recovery stays S4/S5: one forced refresh retry on a 401, then
  typed `platform.session-expired`.
- Desktop is untouched: the gateway config is read only by the web adapter, and
  its main-process transport remains independent.

## Known limitations

- **Deployment scope.** Live for the invite-only Vercel preview; previews or a custom domain need
  their exact origin added to the `GATEWAY_ORIGIN` allowlist, and public use still awaits the
  owner's legal review.
- DNS rebinding is not pinned: the Worker cannot resolve arbitrary DNS itself
  and pin the validated address. The reviewed plan's explicit origins and
  redirect edges are the primary control; review production origins and egress
  guarantees before enabling a source.
- Metadata caching (`W6` allows it) is not implemented; every request goes
  upstream. No persistent page storage.
- The client still does not fetch `/registry/<id>/<revision>` to learn owner
  direct-CORS allowances; direct attempts therefore remain CORS-governed and
  gateway-first/kill-switch behavior applies whenever the gateway is used.
  Consuming the fixed registry policy for direct browser calls is a follow-up
  in S14a/registry integration. S13 ships the signed descriptor/verifier,
  signed gateway policy/registry response and client install/registry
  verification; external catalog distribution and the owner key ceremony
  remain follow-ups.
- One region/one Worker for the small deployment; Durable Object quota state is
  persisted by the platform, while auth/JWKS/marker/kill snapshots remain
  bounded per-isolate caches with their documented ≤30 s windows.
