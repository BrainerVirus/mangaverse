# Invite administration (owner only)

The owner manages the invite-only accounts from a CLI, a Supabase Edge Function or an
owner-only Nitro endpoint. All run the same code: `supabase/functions/_shared/invite-admin.ts`,
which the CLI loads through `scripts/sync/invite-admin-core.mjs` and the Nitro server through
`apps/web/app/lib/invite-admin.server.ts`. Public sign-up stays off
(`supabase/config.jsonc`); nothing here adds a sign-up path, a password invite or a
browser-side service-role call.

## Surfaces

### Hosted Vercel deployment

The static Vercel project does not mount the Nitro `/api/invite-admin` endpoint and never holds
the Supabase service-role key. The hosted path is the `accounts` Edge Function below. Until it is
deployed and the page calls it (#764), use the CLI from the owner's machine with `--hosted`
(credentials from the gitignored `.env.local`).

### Edge Function: `accounts`

`supabase/functions/accounts` answers `POST https://<project>.supabase.co/functions/v1/accounts`
with the same requests, owner check, replies and errors as the endpoint below. It adds:

- **Keys**: Supabase injects them, so no key is copied anywhere. It uses the `default` entry of
  `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS`, or the legacy
  `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_ANON_KEY` when a project has no new keys.
- **CORS**: only the origin of `SITE_URL` may read a reply from a browser. A CORS preflight
  (`OPTIONS`) from that origin gets `204` (any other origin, or a preflight without `SITE_URL`,
  gets the same `404 {"error":"not_found"}` as the endpoint below). This is not the access check;
  the owner's token is.
- **`verify_jwt: false`** (`supabase/config.jsonc`): Supabase's own check would let in any
  signed-in user and the public key, and answer `401`. The function checks every caller itself.

Secrets the owner sets for each project:

| Secret                                                                     | Purpose                                                    |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `INVITE_ADMIN_OWNER_USER_ID`                                               | the one auth user id allowed in; unset closes the function |
| `SITE_URL`                                                                 | the web site that calls the function and opens the links   |
| `RESEND_API_KEY`, `INVITE_EMAIL_FROM`                                      | optional: emails the links, `MangaVerse <noreply@…>`       |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GATEWAY_KV_NAMESPACE_ID` | optional: gateway `disabled-users` updates                 |

**Keep click tracking and open tracking off** for the sending domain in Resend (Domains → the
domain → Configuration) before setting `RESEND_API_KEY`, and check it again after changing domains.
Click tracking rewrites the link in the email, so the token would pass through and be logged by the
tracking server. After the first invite email, check that its button goes straight to `SITE_URL`.

Deploying is manual, nightly's project first, and in this order: the database migrations, this
function, then the web app. Each step works with the one before it. Keep the values in a gitignored
`supabase/functions/.env`:

```sh
supabase secrets set --remote=<ref> --env-file supabase/functions/.env
supabase functions deploy accounts --remote=<ref> --use-api
```

The function runs on the Free plan, which includes 500,000 calls a month.

#### Invite links: `POST /accounts/invite`

The web app's session broker calls this path with `{ "action": "peek" | "redeem", "token": "…" }`.
The token is the only credential, so there is no owner check.

- The link is `<SITE_URL>/invite#<token>`: 32 random bytes that a browser never sends to a server
  by itself. The database keeps only the token's SHA-256 hash, and deletes it when the link is used
  or replaced, or when a later invite finds it expired.
- `peek` answers `{ "status": "open", "email", "expiresAt" }` and changes nothing. `redeem` uses the
  link and answers `{ "status": "open", "tokenHash" }`, a one-time Supabase sign-in the broker
  verifies at once. The browser never sees it.
- A link that is unknown, used, replaced or expired, or whose account is disabled, gets
  `200 { "status": "gone" }`. A failure is `502`, and a link whose sign-in could not be made is
  opened again.
- The link stops working at the account's first sign-in, however that happened: after that it would
  be a second way into somebody's account.
- Both the web broker (`/api/auth/invite`, `/api/auth/redeem`) and `/accounts/invite` enforce a
  bounded per-IP and global token-bucket rate limit (salted SHA-256 client key; no raw IP is stored
  or logged). Rapid bursts receive `429` with `Retry-After` before calling the Edge Function or
  database.

### CLI: `scripts/sync/manage-invites.mjs`

```sh
node scripts/sync/manage-invites.mjs list
node scripts/sync/manage-invites.mjs invite  --email reader@example.com [--no-send] [--show-link]
node scripts/sync/manage-invites.mjs resend  --email reader@example.com [--show-link]
node scripts/sync/manage-invites.mjs disable --email reader@example.com --confirm reader@example.com
node scripts/sync/manage-invites.mjs enable  --email reader@example.com
node scripts/sync/manage-invites.mjs remove  --user-id <uuid> --confirm reader@example.com
```

- The owner credential is the service-role key. By default the CLI targets the local
  stack and reads the key from `supabase status -o env`. `--hosted` is an explicit
  opt-in that reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`,
  `INVITE_ADMIN_OWNER_USER_ID`, the optional Cloudflare KV settings, `SITE_URL` and the Resend
  settings from the environment or the gitignored repo-root `.env.local` (environment variables
  win). Without a URL and key it refuses before any network call.
- `INVITE_ADMIN_OWNER_USER_ID` (optional) stops the owner disabling or removing
  themself.
- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (a token scoped to Workers KV edit on
  the gateway namespace) and `GATEWAY_KV_NAMESPACE_ID` turn on the gateway revocation
  updates (atomic per-user `disabled-user:<userId>` KV keys, plus backward-compatible reads and
  cleanup of the legacy `disabled-users` list, failing closed if that list is malformed). Without
  them, disable and remove still cut sync and the session (see below) and report
  `"gateway": "not_configured"`.
- `SITE_URL` turns on invite links; `RESEND_API_KEY` and `INVITE_EMAIL_FROM` email them. The link is
  printed only with `--show-link`, because whoever has it can sign in.
- Output: one JSON result line on stdout, and one JSON audit line per operation on
  stderr. Exit code 1 on any refusal or failure.

### Endpoint: `POST /api/invite-admin`

Mounted by `apps/web/server/plugins/invite-admin.ts`, which wraps Nitro's `fetch` for that
one path. Like `security-headers.ts`, it must be listed in the Nitro `plugins` option of
`apps/web/vite.config.ts` (and in `knip.json`'s web entries) to be served.

Server environment (runtime only, never build time; Vite's `envPrefix` cannot inline any
of these into a client chunk, and a test checks that):

| Variable                                                                   | Purpose                                            |
| -------------------------------------------------------------------------- | -------------------------------------------------- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`                                        | identity check and the code request                |
| `SUPABASE_SERVICE_ROLE_KEY`                                                | admin API and `sync.accounts`; server process only |
| `INVITE_ADMIN_OWNER_USER_ID`                                               | the one auth user id allowed to call the endpoint  |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GATEWAY_KV_NAMESPACE_ID` | optional: gateway `disabled-users` updates         |

Request: `Authorization: Bearer <the owner's Supabase access token>`,
`Content-Type: application/json`, body (≤ 4 KiB):

```json
{ "action": "list" }
{ "action": "invite", "email": "reader@example.com", "sendCode": true }
{ "action": "resend", "email": "reader@example.com" }
{ "action": "disable", "userId": "<uuid>", "confirm": "reader@example.com" }
{ "action": "enable", "userId": "<uuid>" }
{ "action": "remove", "userId": "<uuid>", "confirm": "reader@example.com" }
```

`resend`, `disable`, `enable` and `remove` take `userId` or `email`.

Owner check: the server asks GoTrue `GET /auth/v1/user` who the bearer is and compares
the id with `INVITE_ADMIN_OWNER_USER_ID`. **Every** request that fails that check, or
arrives while the endpoint is unconfigured, or is not a `POST`, gets the same reply,
`404 {"error":"not_found"}`, and no admin call is made. A non-owner cannot tell the
endpoint exists, let alone which accounts do. The bearer is never logged.

Owner replies carry `Cache-Control: no-store`. Errors:

| Status | `error`                            | Meaning                                              |
| ------ | ---------------------------------- | ---------------------------------------------------- |
| 400    | `invalid_request`, `invalid_email` | malformed body, unknown action, bad address or id    |
| 400    | `confirmation_required`            | `confirm` must repeat the account's email            |
| 404    | `not_found`                        | (owner only) no account matches                      |
| 409    | `disabled`, `not_disabled`, `self` | wrong state, or the owner's own account              |
| 429    | `rate_limited`                     | the email provider refused the code request          |
| 502    | `upstream`                         | Supabase or KV failed; no upstream body is passed on |
| 503    | `not_configured`                   | `resend` without an anon key                         |

## Operations and their contract

**list**: every auth user (public sign-up is off, so all are invitees) with `userId`,
`email`, `status`, `hasSyncMarker`, `gatewayDisabled` (`null` when KV is
not configured), `createdAt`, `lastSignInAt` and `disabledAt`. Status: `disabled` (banned
or disabled by this tool), `no_marker` (auth user without a `sync.accounts` row),
`invited` (never signed in), `active`. `createdAt` and
`lastSignInAt` are days (`2026-12-10`), not times. No password, code, token, name, phone or
metadata is returned.

No operation reads synced content (library, progress, settings, devices). Of the `sync` tables, the
code touches only `sync.accounts`: the user id and generation. Removing an account deletes its data
without reading it.

**invite**: normalizes the address (trim, lowercase, shape check), then creates a
confirmed auth user with a random password nobody sees and its `sync.accounts` marker,
then opens an invite link and emails it. Where links are not set up (no `SITE_URL`, or the Nitro
endpoint), or once somebody has signed in, it requests a sign-in code instead, through the app's
own path (`POST /auth/v1/otp` with the anon key and `create_user: false`). It is idempotent: an existing account is reused
(`created: false`) and its marker ensured, never duplicated; a concurrent create
(`422 email_exists`) re-reads instead of failing. `codeRequest` is `sent`,
`rate_limited` (the account still exists; resend later), `skipped` (`--no-send` /
`sendCode: false`) or `not_configured`. Inviting a disabled account is refused
(`disabled`): `enable` is the explicit way back. With a link, the reply has
`link: { url, expiresAt, email }` and `codeRequest: "skipped"`; `link.email` is what happened to the
message (`sent`, `rate_limited`, `failed`, `skipped`, `not_configured`), and the link works either
way. `--no-send` still makes the link, to send by hand.

**resend**: a new link (the earlier one stops working) or, as above, a fresh code for an
existing, enabled account. Hosted email allows about 30 messages an hour in total (project limit raised
from 4 to 30 on 2026-12-19; the setup script's default remains 4), with Supabase's
per-address 60-second cooldown returning a separate 429 (`... after 55 seconds`).
The app reports that short cooldown as "wait a moment" and only the hourly project
limit as "up to an hour". The code is the six-digit, ten-minute one the sign-in form
promises (`auth.email.otp_length` / `otp_expiry`);
`scripts/sync/configure-hosted-smtp.mjs --check --rate-limit 30` reads the hosted policy
back after it is applied.

**disable** (reversible), in this order:

1. add the user id to the gateway's KV `disabled-users` (gateway answers
   `404 not_available`; KV propagates and isolates refresh within about 90 s),
2. ban the auth user (`ban_duration: 876000h`): no new sign-in, no token refresh; the
   marker's generation and the time are saved in `app_metadata.mangaverse_disabled`,
3. delete the `sync.accounts` marker: `sync.pull`, `sync.push` and direct sync writes
   refuse the still-valid token at once, and the gateway's marker gate refuses within
   its 30 s cache. A database trigger closes the account's invite links with it.

Synced data (records, settings, devices) is **kept**. An already-issued access token
still verifies until `jwt_expiry` (one hour), but every path it could use is closed by
steps 1 and 3.

**enable**: restores the marker at its saved generation (the client sees no generation
change and resumes), lifts the ban, removes the id from `disabled-users`. Invite links from before
stay closed; `resend` makes a new one.

**remove** (permanent): adds the id to `disabled-users`, then deletes the auth user. The
FU11 trigger (`supabase/migrations/20261209220000_sync_offboarding_cascade.sql`) deletes
the marker, records, setting fields and devices in the same transaction. The id stays in
`disabled-users` (ids are never reused). Re-inviting the address afterwards creates a new,
empty account with a new id.

Disable and remove require `confirm` to equal the account's email, and refuse the owner's
own account (`self`). A refusal changes nothing.

## Audit and secrets

Each operation writes one JSON audit line: `{ event: "invite_admin", at, op, actor,
target (user id or null), outcome: ok | refused | failed, code? }`. The CLI writes it to
stderr, the endpoint to the server's stdout. Audit lines carry ids, never addresses.

The service-role key, the Cloudflare token, the random password, bearer tokens and
sign-in codes never appear in a reply, an error message, an audit line or CLI output, and an invite
link appears only in the owner's reply:
errors are built from an operation name and an HTTP status, and upstream bodies are
dropped. Codes are generated and emailed by Supabase; this code never sees them.

## Tests

The files below run in `pnpm test:node`.

`node --test scripts/sync/invite-links.test.mjs` runs links end to end against the same fake: made,
emailed, looked at, used once, refused alike when dead, and reopened after a failed sign-in.
`supabase/tests/03_invite_test.sql` covers the database's side (`pnpm test:sync`).

`node --test scripts/sync/accounts-function.test.mjs` runs the Edge Function's handler: anonymous
callers, non-owners, forged tokens and API keys are refused for every action, a missing setting
closes it, the owner's actions work with new and legacy keys, and only the configured site gets
CORS headers. It does not run Supabase's own platform layer.

`node --test scripts/sync/invite-admin-core.test.mjs` runs the core, the endpoint and the
CLI against an in-memory fake of GoTrue's admin API, PostgREST `sync.accounts`, the OTP
endpoint and the KV API (no network, no real account, no real email): normalization,
idempotent invite, the disable/enable/remove transitions, every refusal path, the
identical non-owner 404, and a scan of every reply, log and output for the fake secrets.
It also checks that none of the server-only variables match the web build's `envPrefix`
and that only the `.server` module in `apps/web/app` reaches the core.
