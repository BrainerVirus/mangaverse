# MangaVerse web gateway

A Cloudflare Worker that fetches reviewed provider destinations for the website.
MangaDex does not allow cross-origin API or image requests and requires other
sites to proxy them ([limitations](https://api.mangadex.org/docs/2-limitations/));
a static page with no server cannot read them. The Worker is an invite-only,
owner-policy-scoped GET gateway for the reviewed entries in `policy.json` or in a newer signed bundle
([Signed policy bundle](#signed-policy-bundle-788)).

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
the edge. Page and image bodies are streamed and never stored; only validated
JSON and HTML metadata responses (`search`, `browseLatest`, `browsePopular`,
`detail`, `chapters`) may be cached briefly on the gateway under W6 (see
**Metadata cache and single-flight** below).

## Routes

| Route                                   | Auth                    | Purpose                                                                                                                                                                                                                                                         |
| --------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                           | `x-health-token` secret | Deploy check: auth/limiter config, limits/bursts/concurrency, cache TTL, refusal/upstream 429 counters, park horizons, policy entries/failures, minimum client version and remaining budget (404 unconfigured / 401 wrong token; never spends the fetch budget) |
| `GET /registry/<providerId>/<revision>` | none                    | Fixed registry lookup of one verified policy entry's public descriptor metadata; never an arbitrary URL proxy                                                                                                                                                   |
| `POST /fetch`                           | Supabase JWT            | Fetch one destination inside that reviewed plan and stream it back. Form fields: `provider`, `version`, `digest`, `operation`, `url`                                                                                                                            |
| `GET /fetch?provider=...&url=...`       | Supabase JWT            | The same with the fields in the query string, for web clients released before the POST form. Remove one release later                                                                                                                                           |
| `OPTIONS *`                             | none                    | CORS preflight (the browser sends `Authorization`)                                                                                                                                                                                                              |

The legacy permissive `/fetch?url=` form is **retired**: a request without a
`provider` is `403 plan_required` and zero upstream traffic is made. `/fetch`
also accepts an optional `headers` field (JSON object of declared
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

`/fetch` responses pass the upstream status (2xx–4xx, except upstream 405 which is rewritten to
`502 upstream_error` so a source cannot trigger the client's legacy GET fallback, and upstream
429 which parks the provider) and the safe headers (`content-type`, `content-length`,
`cache-control`, `etag`, `last-modified`).
Errors are JSON `{ error, ... }`:

| Status | `error`                                                                                                                                                        | When                                                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `bad_url`                                                                                                                                                      | missing/malformed/non-HTTPS/credential target URL                                                                                                                                  |
| 401    | `unauthenticated`                                                                                                                                              | no/expired/forged token, wrong issuer/audience, Supabase rejects it                                                                                                                |
| 403    | `not_invited`                                                                                                                                                  | valid token but no `sync.accounts` marker (never provisioned)                                                                                                                      |
| 403    | `session_revoked`                                                                                                                                              | revoked / unregistered session after cutover                                                                                                                                       |
| 403    | `plan_required`                                                                                                                                                | legacy request without a reviewed provider claim                                                                                                                                   |
| 403    | `plan_not_found` / `plan_mismatch`                                                                                                                             | unknown provider/version/operation, forged digest, or digest not reviewed for that tuple                                                                                           |
| 403    | `plan_denied` (`constraint`: url/origin/domain/path/query/header/language)                                                                                     | bounded target is outside the compiled reviewed plan                                                                                                                               |
| 403    | `route_disabled`                                                                                                                                               | owner policy disabled/expired/not-yet-valid the provider or operation                                                                                                              |
| 403    | `blocked_address` / `redirect_not_allowed`                                                                                                                     | private/loopback literal or a redirect outside reviewed edges/path/query/content                                                                                                   |
| 404    | `not_available` (`scope`: provider/route/host)                                                                                                                 | KV emergency kill or disabled host/user/session                                                                                                                                    |
| 405    | `method_not_allowed`                                                                                                                                           | not `GET` or `POST` (`GET` only for the registry)                                                                                                                                  |
| 429    | `rate_limited`                                                                                                                                                 | per-account minute/day or per-site host bucket/concurrency/share, or an upstream provider park; carries `source`, `scope`, `host`, `endpoint`, `retryAfterMs`, `retryAfterSeconds` |
| 502    | `upstream_error` / `upstream_timeout` / `body_too_large` / `too_many_redirects` / `content_type_not_allowed`                                                   | provider failed, timed out, or broke an approved bound                                                                                                                             |
| 503    | `budget_reached`                                                                                                                                               | shared daily fetch budget is spent (resets at midnight UTC); carries `source: "gateway_quota"`, `scope: "budget"`, `retryAfterSeconds`                                             |
| 503    | `limiter_unavailable` / `gateway_unavailable` / `gateway_disabled` / `policy_unavailable` / `plan_verification_failed` / `not_configured` / `auth_unavailable` | fail-closed outage, kill or unverifiable policy; never passed through                                                                                                              |

`Retry-After` accompanies 429 and budget stops; a 429 also carries
`retryAfterMs`, `retryAfterSeconds`, `source` (`gateway_quota` for our own
account/host/concurrency/share limit, `upstream_mangadex` for an upstream 429 or
provider park), `scope` (`user_rate`, `user_daily`, `host_rate`,
`endpoint_parked`), and the target `host`/`endpoint`. A budget stop is 503
because it is a service-wide stop, not this client's rate; it carries
`source: "gateway_quota"`, `scope: "budget"` and `retryAfterSeconds`.
Per-account/per-site limits use 429.

## What the logs keep

The gateway must not keep a record of what anyone reads or searches for (#764).

- **Cloudflare stores no request log.** By default Workers Logs keeps every request's
  full URL and headers, which include the visitor's IP address, for up to 7 days
  ([docs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)).
  `wrangler.jsonc` sets `logs.invocation_logs: false`, `redact_query_string: true` and
  `traces.enabled: false`, and `test/wrangler-config.test.mjs` fails if that changes. A
  deploy applies them; it does not erase what is already stored, which expires by itself.
- **The target is in the POST body, not the URL**, so a live `wrangler tail` or a setting
  changed by mistake does not show it either. Cloudflare does not log bodies.
- **Check after a deploy:** Cloudflare's docs do not say whether a stored event of ours still
  has request details such as the IP address attached. Open one in Observability and look.
- **Our own events** have no URL, query, title, token, header or account id. `endpoint` is the host
  plus the first path segment only where the reviewed policy spells that segment out;
  where the policy has a placeholder it is the host alone. An unexpected error is logged
  as `unhandled` with its name and stack positions, without its message.
- **Counters** are stored under a keyed hash of the account id, using a random key held in
  the quota object and rotated each UTC day so live counters avoid raw account ids and do not
  link across days. Because the key lives alongside the counters in Durable Object SQLite
  (which Cloudflare can restore to any point in the last 30 days), a day's key is not
  irreversibly gone until that 30-day window passes, and someone with both the stored state and
  a candidate account id could still test membership within that window.

Events: `quota_refused` (`source`, `scope`, `provider`, `operation`,
`host`, `endpoint`, `retryAfterMs`), `upstream_parked` (`parkMs`, `source`,
`provider`, `operation`, `host`, `endpoint`) and `budget_refused` (`source`,
`scope`, `retryAfterMs`). Upstream responses keep the existing `upstream` and
`upstream_failed` events.

To debug a failure, use `event`, `provider`, `operation`, `host` and `status`. Reproduce it
yourself to see the exact address.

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
  values (16 for a parameter that carries languages, 100 for any other);
  **header subset** from the reviewed operation (validated, never forwarded);
  **language mode/count** for v2 `one`/`repeated` and wire-code bounds. A
  language parameter is recognised by its placeholder name, `{language}` or
  `{translatedLanguage}` (any name ending in `language`), or by the operation's
  `language.queryParam`. A template that names its language values anything else
  gets the 100 limit.
- **Redirects**: every hop re-checks HTTPS, private/IP-literal hosts, declared
  domains, same-plan or explicit redirect edge, path template, no query and
  content type; credentials, cookies and caller headers are stripped/never sent,
  hops are bounded.
- **Resources**: cover/page origins must be declared domains (wildcards match
  subdomains only), with declared path templates and image content types. The one query an
  image may carry undeclared is a `v=` cache-buster, which some image hosts put on every file.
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

## Signed policy bundle (#788)

A new source needs no deploy: the owner signs a **bundle**, the same entries as `policy.json` in one document, and
stores it in KV under `policy:active`. Every isolate looks for a new one at most every 60 s, and KV itself can take
another minute to show a write everywhere.

A bundle has `policyVersion`, `minimumClientVersion`, `channel`, `revision`, `keyId`, optional `revokedKeys` and
`revokedDigests`, `entries`, and a `signature` over all of it (`mangaverse.gateway-policy.v1`, a newline, then the
canonical JSON without `signature`). Each entry keeps its own signature. Unlike `policy.json`, it may not carry
`publisherKeys`: only a deploy or `GATEWAY_TRUST_ROOT` can add a key, and only the ids in `bundleKeys` in the deployed
`policy.json` may sign a bundle.

**Which policy is used.** The highest revision among the deployed `policy.json`, the last accepted bundle and the one
in KV. A bundle must be higher than the other two; the same revision with other content is refused. The same revision
with the same content as the deployed policy or the saved bundle changes nothing and is not reported as rejected.

**Raise `revision` with every edit.** Only the revision decides, so an edited `policy.json` that keeps its old number can
lose to a published bundle, and nothing says so. `sign` raises it for you. After a hand edit, raise it yourself:
`pnpm gateway:policy check`, part of `pnpm lint`, fails when a policy file differs from `main` without a higher
revision. New keys in `publisherKeys` and `bundleKeys` need none, because they always come from the deployed file.

**When entries are checked.** The bundle's signature is checked once per bundle text. Each entry's digest, plan and own
signature are checked before its first use, for the requested source only; `/health` checks them all.

**Why the last accepted bundle is also saved in the Durable Object.** With KV alone, a missing, damaged or older bundle
would send a new isolate back to a `policy.json` that may still list a source you removed. Instead:

| In KV                                            | What the Worker does                                              |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| Nothing, or KV is down                           | Keeps the last accepted bundle, or `policy.json` if there is none |
| Unsigned, altered, other channel, older, too big | The same, and `/health` says why in `policy.rejected`             |
| The saved bundle cannot be read                  | A running isolate keeps its policy; a new one answers 503         |
| The saved bundle's key has expired               | 503 until a newer bundle is signed with a valid key               |

- **Going back** to an older policy means signing it again with a higher revision.
- **Deleting `policy:active` undoes nothing.** To stop a source at once use `disabled-providers`.
- **Leaked gateway key:** deploy a `policy.json` with the key revoked and a new one in `bundleKeys`. Bundles signed with
  the old key are dropped, whatever their revision.
- **Lost gateway key** (v1 was lost in December 2026; v2 replaces it): put the new public key in `publisherKeys` and
  `bundleKeys` here and in `catalog-trust.ts`, remove the old one from `policy.json`, and delete `publisherId`, `keyId`
  and `signature` from the entries it signed. `sign` then signs them again without changing their digests, and the
  tests fail until it has. The app keeps the old public key, so what it already signed still verifies. Deploy before
  publishing a bundle: a running Worker refuses a key it was not deployed with.
- **Channels:** `GATEWAY_CHANNEL` is `nightly` on the nightly Worker. Missing or misspelled means `stable`, so a
  nightly bundle never works in production.
- `/health` reports `policy: { channel, origin, revision, rejected }`; `origin` is `deployed`, `bundle` or
  `unavailable`. Logs: `policy_applied`, `policy_rejected`, `policy_saved_unusable`, `policy_store_unavailable`.

### Adding a source without a deploy

Nightly first, then production.

#### Automated CI signing and KV publishing (preferred)

`.github/workflows/gateway-policy.yml` signs every unsigned entry and the channel-bound `PolicyBundle`, verifies the
result with `verifyPolicyBundle()`, and publishes `policy:active` to Cloudflare KV without any manual local signing or
write-back commits to git:

- **Nightly (`gateway-nightly` environment):** runs automatically when a push to `main` changes
  `gateway/policy.nightly.json` (and can be triggered on demand via `workflow_dispatch` with `channel: nightly` and
  optional `dry_run: true`).
- **Production (`gateway-production` environment):** runs when a push to `main` changes `gateway/policy.json` (gated
  by the `gateway-production` GitHub Environment approval rules) or via `workflow_dispatch` with `channel: stable`.
- **Secrets (per environment):** `GATEWAY_SIGNING_KEY` (the Ed25519 PEM matching `bundleKeys` in `gateway/policy.json`),
  `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_ACCOUNT_ID`.
- **Revision rule:** Bump `revision` in `gateway/policy.nightly.json` or `gateway/policy.json` in the PR (`pnpm lint`
  enforces this via `pnpm gateway:policy check`). CI reads the current `policy:active` revision from KV and signs at
  `max(policy.revision, originMainRevision, deployedFloor, currentKvRevision + 1)` with `--no-write-policy` so KV
  always carries signed entries and strictly beats both the deployed `policy.json` and any prior KV bundle.
- **Important note on `gateway/policy.json`:** `gateway/src/gateway.ts` imports `gateway/policy.json` directly as the
  bundled fallback, and `createPolicyRegistry` drops unsigned entries unless they are signed. Keep existing signed
  entries in `gateway/policy.json` intact; CI signs every entry (including unsigned drafts) and the bundle into KV
  `policy:active` at a revision strictly above the deployed `policy.json`.

#### Local manual signing (fallback)

Only the owner has the gateway key locally, so only the owner can run interactive `sign`:

```sh
pnpm gateway:policy draft path/to/source.recipe.json --channel nightly
pnpm gateway:policy sign --key path/to/gateway-key.pem --channel nightly
# run the publish command it prints, then check the source on nightly
pnpm gateway:policy promote <provider-id>
pnpm gateway:policy sign --key path/to/gateway-key.pem
# run the publish command it prints
```

- `draft` takes the requests from the recipe and asks for what a recipe cannot say: image hosts, image paths, redirects
  and whether images need a `Referer`. Review the diff before signing; an unsigned entry opens nothing.
- `sign` supports both local interactive mode (`--key <file.pem>`) and CI non-interactive mode
  (`--key-env <VAR> --channel <nightly|stable> --yes [--out <file>] [--no-write-policy]`). Local interactive mode shows
  what the bundle opens, closes and changes, compares with the last bundle signed on this computer (`gateway/.policy/`)
  and `origin/main`, asks for confirmation, raises the revision, verifies with the Worker's own code, and updates the
  working policy file. Non-interactive `--key-env --yes --no-write-policy` reads the PEM from an environment variable
  without printing it, verifies with `verifyPolicyBundle()`, writes the signed bundle, and leaves `gateway/policy*.json`
  untouched. Neither mode uses the network.
- The nightly policy lives in `policy.nightly.json`, which the first nightly draft creates from `policy.json`. A deploy
  bundles only `policy.json`. If its revision passes nightly's, nightly-only sources close until nightly is signed again.
- Keep the entry of every version still listed in the catalogue's `webReleases`; a request selects by provider, version
  and digest.

## Quotas, limits and kill switch

| Control                   | Default                                                                                  | Where                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Per-account rate (steady) | 1,200/min (refill 20/s); `wrangler.jsonc` sets 240 on production                         | `USER_RPM` var                                                                                                                       |
| Per-account burst         | 240 tokens; 60 on production                                                             | `USER_BURST` var                                                                                                                     |
| Per-account day           | 10,000, and more while 40,000 are left for the four others; unset makes 10,000 the limit | `USER_DAILY_BUDGET` and `DAILY_KEPT_FOR_OTHERS` vars; 1,000 and 4,000 on nightly                                                     |
| Per-site rate (steady)    | 240/min per upstream host (refill 4/s)                                                   | `HOST_RPM` var                                                                                                                       |
| Per-site burst            | 12 tokens (never full rpm)                                                               | `HOST_BURST` var                                                                                                                     |
| Image pace per host       | 2,400/min, 200 at once; 480 and 48 on production                                         | `IMAGE_RPM` and `IMAGE_BURST` vars; image files of `cover` and `page`, never MangaDex                                                |
| Per-account host share    | 50% of `HOST_RPM` or `IMAGE_RPM` (per host, per UTC minute); `wrangler.jsonc` sets 80%   | `HOST_USER_SHARE_PERCENT` var                                                                                                        |
| Per-host concurrency      | 8 in-flight metadata requests, expiring leases; the image pace takes none                | `HOST_CONCURRENCY` var; `HOST_CONCURRENCY_LEASE_MS` default 15 s (`wrangler.jsonc` sets 25 s)                                        |
| Shared daily budget       | 100,000 (minus reserve); `wrangler.jsonc` sets 90,000, and 10,000 on nightly             | `DAILY_BUDGET` var                                                                                                                   |
| Budget reserve            | 5,000 (5% of a small budget)                                                             | `DAILY_BUDGET_RESERVE` var; keeps revoke/health/operator room                                                                        |
| Metadata cache TTL        | 300 s (0 disables cache and single-flight)                                               | `METADATA_CACHE_TTL_MS` var                                                                                                          |
| Metadata stale limit      | 24 h total age, only while the source fails (0 disables)                                 | `METADATA_STALE_MAX_AGE_MS` var                                                                                                      |
| Limiter timeout           | 5 s                                                                                      | `QUOTA_TIMEOUT_MS` var                                                                                                               |
| Upstream 429 park         | `Retry-After` / `x-ratelimit-retry-after`, else 60 s, clamp ≤1 h                         | Durable Object state; provider-wide across reviewed host patterns (plus legacy endpoint/host keys) and bounded 0–50 ms resume jitter |
| Upstream timeout          | 10 s default (`wrangler.jsonc` sets 20 s; plan may lower)                                | `GATEWAY_TIMEOUT_MS` var                                                                                                             |
| Response cap              | 8 MiB (plan may lower)                                                                   | `GATEWAY_MAX_BYTES` var                                                                                                              |
| Allowed origin            | `*`                                                                                      | `GATEWAY_ORIGIN` var: comma-separated exact http(s) origins (unset/empty is `*`; invalid entries fail closed)                        |

**Smooth buckets, fairness and concurrency.** Each bucket refills at its steady
`rpm / 60 s` rate and has a small separate burst capacity (`min(burst, rpm)`).
A fresh bucket starts at that small burst, never at the full per-minute rate, so
a cold bucket cannot fire a minute's requests at MangaDex at once. One account also draws
from a per-host share bucket (`HOST_USER_SHARE_PERCENT`, default 50%) so a single
heavy account cannot drain a shared host allowance while other users still need
it; the per-account `USER_RPM` cap remains in force. Before a metadata
fetch, the Durable Object grants a per-host in-flight lease (`HOST_CONCURRENCY`, default
8); excess in-flight fetches are refused `429 source: gateway_quota, scope:
host_rate` without upstream traffic once the burst hold below runs out, and a lease is released when headers/body
handling finishes (stream close/cancel/error) or expires after
`HOST_CONCURRENCY_LEASE_MS`, so a crashed request cannot deadlock a host.

**Few limiter requests per image.** The free plan allows 100,000 Durable Object
requests a day for the whole Cloudflare account, both gateways together, next to
its 100,000 Worker requests. So one `admit` call counts the request, checks the
account and takes the host:

| Request                                                      | Calls                          |
| ------------------------------------------------------------ | ------------------------------ |
| Page at the image pace, or a cover already cached            | 1 (`admit`)                    |
| New cover at the image pace                                  | 2 (`admit`, `host`)            |
| Page at the metadata pace (MangaDex), or a recipe's `pages`  | 2 (`admit`, `release`)         |
| New cover at the metadata pace, or other metadata not cached | 3 (`admit`, `host`, `release`) |
| Any of them that waited for its turn                         | 1 more (`park_check`)          |

A turn at the metadata pace that is at most a second away is granted with its wait, so it is
not asked for again. A later turn is refused with its time, and asking again is one more call.

Images at the image pace take no in-flight lease: the pace already bounds them, and a
lease costs a second call to release it. Every call of a request spends the shared
daily budget, so the budget stops the gateway before Cloudflare does. Reading the
policy, saving it and `/health` do not.

**What has the image pace.** `cover` and `page` requests, except on MangaDex. On a host
that also serves metadata (with or without `www.`) the path must end in an image extension
and be no page of the recipe, or a page asked for as a picture would skip the metadata pace.

**Deploys.** The Worker and its quota object can run different versions for a moment
during a deploy or a rollback. If their calls differ, the gateway refuses closed with
`503 limiter_unavailable` until both have moved.

**Burst hold.** An account or image wait that fits in `QUOTA_HOLD_MS`
(default 3 s, `0` refuses at once) is granted at once with the time to wait, so
the request waits its turn without asking again. After a wait it only looks whether the source has been
parked meanwhile, so a 429 stops the requests already in line. A metadata host wait is held and
asked again instead of answered `429`. A held request is not counted as a refusal. Upstream parks and daily budgets are never held.

**Provider-wide upstream 429 parks.** MangaDex documents that a 429 applies to
all `*.mangadex.org` until the rate recovers, and persisting through 429 can
trigger a temporary IP ban. An upstream 429 therefore parks the provider across
all reviewed host patterns in its policy document (`api.mangadex.org`,
`uploads.mangadex.org`, `*.mangadex.network` for MangaDex), plus the legacy
endpoint/host keys for compatibility, for the parsed `Retry-After` /
`x-ratelimit-retry-after` horizon (default 60 s, clamped ≤1 h, plus a bounded
deterministic 0–50 ms resume jitter that never shortens the horizon). Requests
to any sibling endpoint/host during the park refuse `429 source:
upstream_mangadex, scope: endpoint_parked` with zero upstream traffic; once the
horizon passes, requests resume. Upstream 429/park counts are persisted in the
quota object and reported by `/health`.

**Cross-isolate accounting.** The Worker binds one `GATEWAY_QUOTA` Durable
Object (`QuotaDurableObject`, SQLite-backed class in `wrangler.jsonc`). Every
account minute/daily counter, site minute bucket, per-account host share,
in-flight lease, endpoint/provider park, refusal/upstream 429 counter and shared
invocation count is decided in that one named object, which serializes its turns
and persists state; two isolates cannot both spend the last unit. A missing
binding, timeout, non-200 or malformed limiter answer refuses `503
limiter_unavailable`; there is no fallback to isolate-local counters. `/health`
reports `limiterAvailable`. The daily budget counts every non-preflight fetch
invocation and stops at `DAILY_BUDGET - reserve`; `OPTIONS` CORS preflights
still count as Worker invocations at the platform layer but answer 204 at the
edge without touching the Quota Durable Object or `DAILY_BUDGET`.
`/health` itself never counts and stays exempt.

**Metadata & cover cache and single-flight (W6).** Validated JSON and HTML
metadata GETs for the reviewed `search`, `browseLatest`, `browsePopular`,
`detail` and `chapters` operations are cached with a default TTL of 300 s
(`METADATA_CACHE_TTL_MS`, 0 disables), and validated `cover` image resources up
to 2 MiB are cached with a default TTL of 24 h (`COVER_CACHE_TTL_MS`, 0
disables). Both caches are read-through stores backed by the Cloudflare Cache
API (`caches.default`) with a byte-bounded in-isolate TTL Map fallback when
unavailable. Concurrent identical cacheable requests in an isolate are coalesced
single-flight into one upstream fetch, and each caller receives an independently
readable response body. Cache keys are scoped to
`provider + version + plan digest + operation + target URL` and never include a
caller bearer token.

- Auth, session/invite gates, the KV kill switch, policy/plan validation, the
  per-account quota and the daily budget check all run before anything is served
  from cache; a revoked/uninvited caller or denied/killed route never sees a
  cached response.
- Never cached: `pages`/at-home responses, chapter `page` images (or untyped
  image URLs on wildcard-tail providers where `cover` and `page` share a path
  template), `image/svg+xml`, covers over 2 MiB, non-200 statuses, 429/5xx, and
  responses with `cache-control: private` or `no-store`. Chapter page bodies are
  never stored or buffered for cache.
- Cache hits skip upstream park checks, host tokens, concurrency leases and
  upstream fetches (so they do not consume host quota, add extra DO RPCs or
  trigger 429 parks), while the request still counts as a Worker invocation and
  still checks the caller's account quota/budget. Cacheable responses emit
  `Cache-Control: private, max-age=<ttl>`, which only the older GET form can use:
  browsers never cache a POST. In exchange a POST needs one CORS preflight per two
  hours instead of one per target, and preflights count against the free daily
  requests. `pages`/`page` and uncached responses emit `Cache-Control: no-store`, and `/registry/<id>/<rev>`
  emits `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.
- A cache miss/leader buffers the metadata or cover body under the existing
  `maxBytes` cap; an over-cap stream becomes `502 body_too_large` and is not
  stored. Upstream fetches advertise `Accept-Encoding: gzip, br` and strip stale
  compressed `Content-Length` headers on pass-through streams.

**Stale copies when the source fails (#766).** The Cloudflare Cache API ignores
`stale-while-revalidate` and `stale-if-error`, so the Worker does it explicitly.
A metadata copy stops being an answer after `METADATA_CACHE_TTL_MS`, but is kept
until its total age reaches `METADATA_STALE_MAX_AGE_MS` (default 24 h, 0 disables).

- Past its fresh lifetime the source is always asked first. The old copy answers
  only when that refresh is rate-limited (an upstream 429, a park, or the host
  allowance), times out, fails in transport, or returns a 5xx. During a park this
  costs no upstream request.
- While a copy stands by, the upstream timeout drops to 5 s, because the web client
  stops waiting after 15 s.
- Auth, invite/session, kill switch, plan, account quota and daily budget still run
  first and are never hidden by a stale copy. Neither is a limiter outage, a refused
  redirect, a wrong content type or an over-cap body.
- When the source itself answers with something that is not cacheable (404, 403,
  `private`, `no-store`), the old copy is dropped. Upstream `no-cache`,
  `must-revalidate` and `proxy-revalidate` opt a response out of stale use.
- A stale answer carries `Age` (exposed through CORS) and `Cache-Control: no-store`, so
  a browser never stores it as fresh. The web client dates its own saved copy by that
  age, so the two 24 h limits do not add up. It also logs `stale_served` (`provider`, `operation`, `host`,
  `endpoint`, `ageMs`). `/health` reports `cache.staleServed`.
- Covers have no stale window: their fresh lifetime is already 24 h. MangaDex's
  "read this at MangaDex" picture arrives as `private, no-store` and is never stored.
- The Cache API is per data centre and may evict early, so a quiet region can still
  miss. Refreshes are single-flight per isolate, not across isolates.

**`/health` monitoring summary.** With the `x-health-token` secret, `/health`
returns non-secret limiter configuration and day-scoped metrics (404 when no
health token is configured, 401 when the token is wrong; never spends the fetch
budget): `limits` (steady rpm, bursts, share percent, concurrency, lease ms,
daily budget/reserve, `metadataCacheTtlMs`, `metadataStaleMaxAgeMs`,
`coverCacheTtlMs`), `cache` and
`coverCache` (TTL, enabled, hits, misses, coalesced, stores, stale limit and
stale served, in-flight),
`refusals` by `source` and `scope` (`gateway_quota` vs `upstream_mangadex`), `upstream` (`rateLimited429`, `parks`,
`byHost`, active `parkHorizons` with remaining ms/domains), `budgetRemaining`,
`effectiveBudget`, plus the existing auth/policy/limiter fields. Refusal and
upstream 429/park counters persist in the quota Durable Object and reset at UTC
day rollover. **Tuning note:** only the daily limits protect the free plan. `DAILY_KEPT_FOR_OTHERS` is one pool
for everyone else, in budget units: a request that has to reach the source costs one to three,
more when it waits for a place, and a refused one still costs one, so a share is room kept, not
a promised number of pages. `USER_RPM` guards
against a runaway client, and the host and image paces keep a source from blocking
the gateway's shared address. Raise the image pace on nightly first and watch
`upstream.rateLimited429` and the parks in `/health`. Do not raise `HOST_RPM` for
speed: MangaDex allows ~5 requests a second per address, and everything it serves
shares that pace. Use the KV `disabled-routes` kill (e.g. `mangadex:pages`) as the
emergency lever for upstream 403/429 escalation without deploying.

**Kill switch** (KV namespace bound as `GATEWAY_KV`, read at most every 30 s per
isolate; free KV allows 100,000 reads a day). KV is emergency deny/configuration
with known propagation, never a strict atomic counter:

| Key                   | Value                                                                                           | Effect                                     |
| --------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `disabled-gateway`    | `1`/`true` (anything except empty/`0`/`false`/`off`/`no`)                                       | `503 gateway_disabled`, zero outbound      |
| `disabled-hosts`      | JSON array or newline list of hosts/wildcards, e.g. `["api.mangadex.org","*.mangadex.network"]` | `404 not_available`, no outbound request   |
| `disabled-providers`  | provider ids, `providerId@version` or `providerId#digest`                                       | `404 not_available` with `scope: provider` |
| `disabled-routes`     | the same tokens plus `:operation` (e.g. `mangadex:pages`, `mangadex@0.1.3:search`)              | `404 not_available` with `scope: route`    |
| `disabled-users`      | legacy list of Supabase user ids (`sub`)                                                        | `404 not_available` for that account       |
| `disabled-user:<sub>` | atomic per-user key (truthy value, e.g. `1`; written by invite admin to avoid list write races) | `404 not_available` for that account       |
| `disabled-sessions`   | `sub:session_id` pairs (S5 emergency per-session kill)                                          | `404 not_available` for that session only  |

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
upstream fetch, quota cross-isolate races and storage restart, smooth token
burst/refill bounds, per-host concurrency leases and expiry, per-account host
fairness, W6 metadata cache hit/miss/TTL expiry,
stale copies on 429/park/5xx/timeout and their 24 h limit, single-flight coalescing,
non-cacheable/no-store/private/non-JSON/error exclusions, cache bypass on
auth/kill/plan/park checks, provider-wide 429 parking and recovery with injected
clock, structured refusal/park logs without URL/query/token, `/health` config and
persisted day-scoped counters, kill-switch and enablement matrices, fail-closed
KV/limiter/policy outages, the fixed registry route, auth/session S5 bounds,
redirects, caps, and health. The optional real-workerd smoke test
(`node gateway/test/wrangler-smoke.mjs`) boots `wrangler dev` with the local
DO/KV bindings and a Supabase stub.

## Deployment (live 2026-12-19)

The Worker is deployed at `https://mangaverse-gateway.cpincetti.workers.dev` (owner's Cloudflare
account, KV namespace `b13f835988f0417daf5ea498a15add34`, Durable Object migration `v1`). Secrets
`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `HEALTH_TOKEN` are set; on 2026-12-20 the Worker was redeployed
with the exact multi-origin CORS allowlist and `GATEWAY_ORIGIN` is
`https://mangaverse-web.vercel.app,https://mangaverse-web-nightly.vercel.app` (a comma-separated
allowlist of exact http(s) origins; update it if the site origin changes or a custom domain is added).
The Vercel projects have `GATEWAY_URL` set to the Worker origin. On 2026-12-20 the Worker was
redeployed with the signed `policy.json` covering all five official families (`mangadex` 0.1.3,
`manhwaus` 1.0.0, `asurascans` 1.0.0, `apollcomics` 1.0.0, `mangagoku` 1.0.0), `GATEWAY_TIMEOUT_MS=20000`,
and `METADATA_CACHE_TTL_MS=180000`; all five `/registry/<id>/1` endpoints return 200 and
`/registry/remanga/1` returns 404.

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

A takedown is a KV write, no deploy. **Each write replaces the whole list**, so anything you leave out opens again. Read
the current value first, then write it back with the new item added:

```sh
npx wrangler@4.172.1 kv key get disabled-providers --binding GATEWAY_KV --remote
# a whole source; "manhwaus" stands for what was already listed
npx wrangler@4.172.1 kv key put disabled-providers '["manhwaus","mangagoku"]' --binding GATEWAY_KV --remote

npx wrangler@4.172.1 kv key get disabled-routes --binding GATEWAY_KV --remote
# one operation of a source
npx wrangler@4.172.1 kv key put disabled-routes '["mangadex:pages"]' --binding GATEWAY_KV --remote
```

Add `--env nightly` for nightly. Without `--remote`, wrangler 4 only uses a copy on this computer and the source stays up.

### Nightly Worker (live 2026-12-24)

`env.nightly` in `wrangler.jsonc` is a second Worker, `mangaverse-gateway-nightly`, at
`https://gateway-nightly.mangaverse.moe` only (`workers_dev` is off). It has its own KV namespace, Durable Object and 10,000
of the account's 100,000 daily requests, and it accepts sign-ins from the nightly Supabase project only.

- Deploy from `gateway/` with `npx wrangler@4.172.1 deploy --env nightly`. **Without `--env nightly` you deploy production.**
- Secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `HEALTH_TOKEN` and `GATEWAY_ORIGIN`
  (`https://nightly.mangaverse.moe,https://mangaverse-web-nightly.vercel.app`). Change one with
  `npx wrangler@4.172.1 secret put <name> --env nightly`.
- Check `/health` with the token: `policy.channel` must be `nightly`. A new policy bundle can take two minutes to show.

## Legal note (from the spec)

> The gateway fetches and transmits pages itself, which is the highest legal
> exposure in this product. Keep it private, and get legal advice before any
> public use.

Invite-only access, a reviewed owner policy, a GET-only boundary, a shared
rate/budget stop and a kill switch are the controls this code adds. They do not
replace advice.

## Client routing seam

`packages/platform/src/web.ts` keeps the gateway as a transport option:

- The web build sets `preferGateway`: every MangaDex request, covers and chapter
  pages included, goes local data → gateway. MangaDex refuses cross-origin API
  calls and answers a cross-origin image request with a `200` placeholder
  picture, which no fallback can detect from the status. Image bytes therefore
  count against the account, host and daily limits above.
- Without `preferGateway`, requests go local data → direct → gateway (spec W4):
  the gateway is used when the direct request fails with a CORS/network error,
  answers 403, or hides a redirect.
- The client keeps at most 4 requests in flight per upstream host and waits out
  a short refusal once for all of them.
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

## Scope and egress (2026-12-20)

This Worker is the **sole web proxy** for MangaVerse's closed invite-only group
(~5 users on free tiers). There is no Vercel backend proxy: a live egress spike
(2026-12-20) tested MangaDex and all five official families from both Cloudflare
Workers (`AS13335`) and Vercel Serverless (`iad1` / AWS `AS16509`) and measured
the exact same 4/5 pass rate (`manhwaus`, `asurascans`, `apollcomics`,
`mangagoku` all 200; `remanga` 403 behind DDoS-Guard on both). Keeping all
proxying on Cloudflare avoids Vercel Hobby's 100 GB/mo bandwidth cap and 4.5 MB
body limit while reusing this Worker's JWT auth, Durable Object quotas and KV
kill switch.

- **Eligible on web (gateway):** MangaDex plus reviewed, owner-signed official
  families that pass Cloudflare Worker egress (`manhwaus`, `asurascans`,
  `apollcomics`, `mangagoku` — added in G1a alongside policy-derived `Referer`
  for hotlink-protected image hosts and per-provider `User-Agent`).
- **Desktop only:** Datacenter-blocked sources (`remanga`, DDoS-Guard 403) and
  third-party community registries. They never route through this gateway and
  are labeled **Desktop only** on web; Electron fetches them directly from the
  user's own IP with no account required.

## Known limitations

- **Deployment scope.** Live for the invite-only Vercel preview; previews or a custom domain need
  their exact origin added to the `GATEWAY_ORIGIN` allowlist, and public use still awaits the
  owner's legal review.
- DNS rebinding is not pinned: the Worker cannot resolve arbitrary DNS itself
  and pin the validated address. The reviewed plan's explicit origins and
  redirect edges are the primary control; review production origins and egress
  guarantees before enabling a source.
- Metadata caching (`W6`) is implemented for validated JSON metadata only
  (`search`, `detail`, `chapters`) with a short configurable TTL, a bounded stale
  copy for source failures and single-flight coalescing; page/image bodies, at-home JSON, errors and
  `private`/`no-store` responses are never stored. No persistent page storage or
  shared page cache exists.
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
