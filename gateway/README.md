# MangaVerse web gateway

A Cloudflare Worker that fetches provider URLs for the website. MangaDex does not
allow cross-origin API or image requests and requires other sites to proxy them
([limitations](https://api.mangadex.org/docs/2-limitations/)); a static page with
no server cannot read them. This Worker is that server, for the **bundled
MangaDex provider only**, behind an invite-only Supabase account.

Spec: `docs/overhaul/10-web.md` (W1–W7). The desktop transport
(`apps/desktop/src/main/main-process-fetch.ts`) is the policy this mirrors.

```
browser ── local data ──▶ direct fetch ──(CORS/network fails)──▶ gateway /fetch ──▶ provider
                              │                                      │
                              └── community recipe: desktop only     └── JWT + account + allowlist
                                                                          + SSRF + limits + kill switch
```

The Worker only **fetches and returns bytes**. Recipes parse the response on the
device (spec W3), so provider logic stays shared with Electron and never runs on
the edge.

## Routes

| Route             | Auth                    | Purpose                                                                                                                 |
| ----------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GET /health`     | `x-health-token` secret | Deploy/uptime check: `{ status, authConfigured, allowlistedHosts, budgetRemaining }` (404 when no secret is configured) |
| `GET /fetch?url=` | Supabase JWT            | Fetch one allowlisted HTTPS URL and stream the response back                                                            |
| `OPTIONS *`       | none                    | CORS preflight (the browser sends `Authorization`)                                                                      |

`/fetch` responses pass the upstream status (2xx–4xx) and the safe headers
(`content-type`, `content-length`, `cache-control`, `etag`, `last-modified`).
Bodies are streamed and never written down. Errors are JSON `{ error }`:

| Status | `error`                                                                         | When                                                                                                   |
| ------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 400    | `bad_url`                                                                       | missing, malformed, non-HTTPS, or credential-bearing URL                                               |
| 401    | `unauthenticated`                                                               | no/expired/forged token, wrong issuer or audience, Supabase rejects it                                 |
| 403    | `not_invited`                                                                   | valid token but no `sync.accounts` marker (never provisioned)                                          |
| 403    | `not_allowlisted` / `redirect_not_allowed`                                      | host off the committed allowlist, on the first hop or a redirect                                       |
| 403    | `blocked_address`                                                               | private, loopback, link-local or IP-literal host                                                       |
| 404    | `not_available`                                                                 | host or user disabled by the KV kill switch                                                            |
| 405    | `method_not_allowed`                                                            | not `GET`                                                                                              |
| 429    | `rate_limited`                                                                  | per-user minute/day or per-host bucket, or an upstream retry park (`scope: user_daily` at the day cap) |
| 502    | `upstream_error` / `upstream_timeout` / `body_too_large` / `too_many_redirects` | the provider failed, timed out, or broke a bound                                                       |
| 503    | `budget_reached`                                                                | the daily request budget is spent (resets at midnight UTC)                                             |
| 503    | `not_configured` / `auth_unavailable`                                           | missing env, or Supabase unreachable (fail closed)                                                     |

A 429 and a 503 budget stop both carry `Retry-After`; a budget stop also carries
`retryAfterSeconds`. The budget uses **503** on purpose: it is a service-wide
stop, not this client's rate. Per-user/per-host limits use 429.

## Auth

1. **Signature**: `Authorization: Bearer <jwt>`, ES256 only, verified against
   the project's JWKS at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`
   (cached five minutes; imported keys cached by `kid`).
2. **Claims**: `exp` (exact), `nbf` (60 s skew), `iss` = `${SUPABASE_URL}/auth/v1`,
   `aud` includes `authenticated`, non-empty `sub`.
3. **Provisioned-account gate**: the same token must read its own `sync.accounts` row through
   PostgREST (`GET /rest/v1/accounts?select=user_id&limit=1`,
   `Accept-Profile: sync`, `apikey: SUPABASE_ANON_KEY`). RLS returns only the
   caller's row; an empty result is `403 not_invited`. The result is cached 30 s
   per isolate.
   **Deleted users**: PostgREST checks only a token's signature and expiry, but
   deleting an auth user (dashboard or admin API) fires the
   `sync_purge_deleted_user` trigger on `auth.users`
   (`supabase/migrations/20261209220000_sync_offboarding_cascade.sql`), which
   removes the user's marker, records, setting fields and devices in the same
   transaction. The user's still-unexpired token then gets `403 not_invited` here
   and `403` from `sync.pull`, `sync.push` and direct sync-table writes. An isolate
   that admitted the user in the last 30 s keeps its cached marker read until the
   cache expires, so a gateway route can stay open for up to 30 s after the
   deletion; for an immediate cut, list the user in `disabled-users` (item 4)
   before deleting it. Measured on the local stack by
   `scripts/sync/offboarding.mjs` (part of `pnpm test:sync`).
   **Revoked sessions (S5)**: admission is also checked against
   `sync.session_state()` for the token's `(sub, session_id)` pair. The cache key is
   `(issuer, sub, sid)`, never the user alone: a positive entry lasts at most 30 s,
   a denial (revoked / not invited / unregistered after the server cutover) only 5 s,
   so revoking one session refuses it at the gateway within those bounds while the
   account's other sessions keep working. A verifier outage or malformed answer is
   `503 auth_unavailable` — never fail-open. `403 session_revoked` is the refusal.
4. **Disabled users**: a banned account keeps a validly signed token until it
   expires; the anon key cannot read the admin API. The owner therefore revokes
   within about 90 s with the KV `disabled-users` list (below), and a token stops
   refreshing within the project's `jwt_expiry` (one hour in
   `supabase/config.jsonc`). This latency is a real limitation, stated here
   rather than hidden.

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are public values (the anon key is public
by design; RLS is the boundary). Never put a service-role key in the Worker.

## Allowlist and address checks

`src/allowlist.ts` is the single committed source of truth and is **default-deny**.
It lists only the bundled MangaDex hosts:

| Provider   | Hosts                                                            |
| ---------- | ---------------------------------------------------------------- |
| `mangadex` | `api.mangadex.org`, `uploads.mangadex.org`, `*.mangadex.network` |

Wildcards match subdomains only, never the apex (the same rule as
`providerDomainsAllowHost`). Extending the list is a deploy: review the recipe's
declared domains, add them, ship a new Worker version.

Every hop is checked before it is contacted:

- HTTPS only; no embedded credentials.
- The literal host may not be `localhost`, an IP literal in a private/loopback/
  link-local/CGNAT/reserved range, or `metadata.google.internal`. The WHATWG URL
  parser canonicalizes decimal, hex and IPv4-mapped IPv6 forms first, so
  `0x7f000001`, `2130706433` and `[::ffff:127.0.0.1]` are refused.
- At most 5 redirects; every `Location` is re-parsed, re-checked and refused
  unless it is on the allowlist and still HTTPS (no TLS downgrade).
- **Honest difference from desktop**: a Worker cannot resolve arbitrary DNS
  itself and pin the address it validated. Workerd resolves the hostname
  server-side after these string checks. A DNS-rebinding-style attack (a public
  name resolving to a private address at fetch time) is therefore not closed by
  this Worker the way the desktop main process closes it by pinning a validated
  address. The allowlist is the primary control: only known provider hostnames
  are fetched.

Other mirrors of the desktop policy: a real `User-Agent`
(`MangaVerse/0.0.1 (+https://github.com/BrainerVirus/mangaverse)`), no `Via`
header, a 10 s per-hop timeout, an 8 MiB body cap, and no request headers or
cookies sent upstream. A declared `Content-Length` is checked against the cap
before the body is read; when it is within the cap the body is passed through
natively (HTTP framing already bounds it), which avoids the per-chunk JS cost on
the free plan's 10 ms CPU budget. A chunked or undeclared body is counted while
streaming and the read is aborted at the cap.

## Limits and kill switch

| Control           | Default                                              | Where                                                       |
| ----------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| Per-user rate     | 60/min                                               | `USER_RPM` var                                              |
| Per-user day      | 10,000 / user (a share of the daily budget)          | `USER_DAILY_BUDGET` var, 429 at the cap                     |
| Per-host rate     | 120/min                                              | `HOST_RPM` var                                              |
| Daily budget      | 100,000 Worker invocations                           | `DAILY_BUDGET` var (free Workers allowance)                 |
| Upstream 429 park | `Retry-After` / `x-ratelimit-retry-after`, else 60 s | in-memory, per endpoint class (host + first path segment)   |
| Upstream timeout  | 10 s                                                 | `GATEWAY_TIMEOUT_MS` var                                    |
| Response cap      | 8 MiB                                                | `GATEWAY_MAX_BYTES` var                                     |
| Allowed origin    | `*`                                                  | `GATEWAY_ORIGIN` var (set to the site origin in production) |

A user's daily share keeps one client from spending the whole shared budget:
60/min is 86,400/day, close to the entire 100,000 allowance on one isolate. The
default of 10,000 is `100,000 / ~10` expected invite-only users, and at ~30 image
requests a chapter that is ~333 chapters a day, far above normal reading. Tune
`USER_DAILY_BUDGET` to the real user count. It resets at UTC midnight like the
global budget and returns 429 with `Retry-After` until then.

An upstream 429 parks only its endpoint class (host plus the first path segment,
e.g. `api.mangadex.org/at-home`), not the whole host, so a MangaDex at-home
limit does not stop `/manga` or `/chapter`. The header is read as
`Retry-After`, else `x-ratelimit-retry-after` epoch seconds, else the 60 s
default.

Limits are **in-memory and per isolate**. Cloudflare runs several isolates, so
these are honest per-isolate figures and the daily budget is a best-effort stop
that can be overshot by the number of live isolates. Persistent counters would
need a Durable Object, which this slice does not add. The budget resets at
midnight UTC, matching the spec's failure table.

The budget counts every invocation, because the Workers allowance does: `/fetch`
sends `Authorization`, so the browser preflights each distinct URL and one fetch
usually costs two requests (an `OPTIONS` and the `GET`). Preflight answers carry
`Access-Control-Max-Age: 7200`, which saves the preflight only for a repeated URL.
Plan on roughly 50,000 fetches a day on the free plan, not 100,000.

**Kill switch** (KV namespace bound as `GATEWAY_KV`, read at most every 30 s per
isolate; free KV allows 100,000 reads a day):

| Key                 | Value                                                                                             | Effect                                    |
| ------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `disabled-hosts`    | JSON array (or newline list) of hosts/wildcards, e.g. `["api.mangadex.org","*.mangadex.network"]` | `404 not_available`, no outbound request  |
| `disabled-users`    | JSON array of Supabase user ids (`sub`)                                                           | `404 not_available` for that session      |
| `disabled-sessions` | JSON array of `sub:session_id` pairs (the S5 emergency per-session kill)                          | `404 not_available` for that session only |

A KV read failure keeps the last good snapshot, so an applied takedown is never
invalidated by a transient KV error; a cold isolate with no successful read yet
disables nothing, and retries on its next request. A write takes effect within
about 90 s: KV propagates in up to 60 s and each isolate reuses a read for 30 s. The binding is optional in code, but `wrangler.jsonc` declares
it with a placeholder id so local dev and the smoke test can exercise it.

## Local development

Prerequisites: Node 22+ (this repo uses 25) and no Cloudflare account.

```sh
cd gateway
npx wrangler@4.172.1 dev \
  --var SUPABASE_URL:http://127.0.0.1:54321 \
  --var SUPABASE_ANON_KEY:<local anon key>
```

Or put the two values in `gateway/.dev.vars` (gitignored):

```
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=<local anon key>
```

`SUPABASE_URL=http://127.0.0.1:54321` is what `supabase start` serves locally;
its JWKS and PostgREST are the same endpoints the Worker uses in production. A
signed-in session token from the local web app is a valid test token.

Health check: `curl http://127.0.0.1:8787/health`.

## Tests

```sh
cd gateway
npm test          # node --test test/*.test.mjs — every policy case against the handler
npm run test:smoke # real workerd through `wrangler dev` + a local Supabase stub
```

`npm test` covers: health, preflight, method/path errors, missing/malformed/
expired/wrong-issuer/wrong-audience/forged tokens, the invite marker and a
Supabase rejection, allowlisted streaming with the real User-Agent, off-allowlist
and private hosts with zero outbound calls, bad URLs, redirects to an allowed
host, off-allowlist/downgrade/looping redirects, upstream 5xx and timeouts, the
declared and streamed size caps, upstream 429 parking, per-user and per-host
buckets, the daily budget, and the host/user/wildcard/stale KV kill switch.

`test:smoke` boots the real Worker in workerd, with a local stub for
`SUPABASE_URL` (JWKS + account marker) and mints a real ES256 token. It asserts
health, 401 without a token, 403 off-allowlist and for private literals, 400 for
HTTP, a real allowlisted MangaDex fetch (skipped offline), and a KV kill-switch
takedown written with `wrangler kv key put --local`.

## Deploy (when the owner provides a Cloudflare account)

Deploy is **not part of this slice**: there is no account, and the real-site gate
in the spec is the owner's decision. The steps, for then:

1. `wrangler login` (or `CLOUDFLARE_API_TOKEN`).
2. Create the KV namespace: `npx wrangler kv namespace create GATEWAY_KV`, then
   replace the placeholder id in `wrangler.jsonc`.
3. Set the public project values:
   `npx wrangler secret put SUPABASE_URL` and
   `npx wrangler secret put SUPABASE_ANON_KEY`.
   Also set the health secret: `npx wrangler secret put HEALTH_TOKEN`
   (a long random value; `/health` 404s until it exists and 401s without a
   matching `x-health-token` header).
4. Set `GATEWAY_ORIGIN` to the website origin (not `*`) in `wrangler.jsonc`.
5. `npx wrangler deploy`.
6. Add the resulting Worker URL as `GATEWAY_URL` to the web build environment
   (Vite inlines `VITE_`/`SUPABASE_*`/`GATEWAY_URL`; see
   `apps/web/vite.config.ts`).
7. Check `GET /health` with the token
   (`curl -H "x-health-token: <value>" https://<worker>/health`), then one
   allowed URL with a real session token.

A takedown is a KV write, no deploy:
`npx wrangler kv key put --binding GATEWAY_KV disabled-hosts '["api.example"]'`.

## Legal note (from the spec)

> The gateway fetches and transmits pages itself, which is the highest legal
> exposure in this product. Keep it private, and get legal advice before any
> public use.

Invite-only access, a bundled-provider-only allowlist, a private deployment, a
rate/budget stop and a kill switch are the controls this code adds. They do not
replace advice.

## Client routing seam

`packages/platform/src/web.ts` keeps the gateway as a transport option:

- Requests go local data → direct → gateway (`spec W4`).
- The gateway is used only for the bundled `mangadex` provider, when the build
  has `GATEWAY_URL` and the signed-in session holds an access token.
- The trigger is a CORS/network failure on the direct request, a direct
  HTTP 403 (the provider edge refusing the browser origin, e.g. MangaDex
  off-localhost), a redirect the browser hid, or `preferGateway` when a
  deployment wants gateway-first.
- Images (`network.fetchBytes`) follow the same rule; API requests
  (`providerNetwork.request`) pass the gateway's status/body through.
- Desktop is untouched: the gateway config is read only by the web adapter.
- Community recipes are desktop-only: web installation is refused by install
  policy, they never run on the web and never reach the gateway; recipes
  installed before that policy (or on desktop) remain listed with a blocked
  badge and their metadata visible.

## Known limitations

- **Deploy deferred.** No Cloudflare account was used; everything above was
  built and tested locally in workerd.
- Per-isolate limits and budget (see above).
- Disabled-user revocation is KV-immediate or expiry-bounded (see Auth).
- A deleted user is refused once its marker is gone, after at most the 30 s
  per-isolate marker cache (see Auth).
- DNS rebinding is not pinned (see Allowlist).
- Metadata caching (`W6` allows it) is not implemented; every request goes
  upstream.
- One region/one Worker; no Durable Objects, no persistent counters.
