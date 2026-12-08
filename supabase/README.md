# Supabase sync (local)

This directory holds the server contract for optional cross-device sync (#225). Local
SQLite stays the source of truth (spec S1); this project is a copy that the app uses only
when an invited user signs in. Page images, credentials and device-only tables never
reach it (S8, table coverage in `docs/overhaul/08-sync.md`).

The migrations are portable to a hosted Supabase project. The TypeScript view of the
same contract lives in `packages/shared/src/sync-contract.ts`. On a hosted project, add
`sync` under Settings → API → Exposed schemas (the dashboard setting, not `config.jsonc`,
which only drives the local stack).

## Local workflow

```sh
supabase start          # starts Postgres, Auth, REST, Studio; prints the local URLs/keys
supabase db reset       # recreates the database and applies every migration + seed
supabase stop           # stops the stack when you are done
```

`supabase start` prints local-only default keys. They are demo values generated for the
local stack; never copy them into `.env`, CI or a deployed app. A hosted project uses its
own publishable key and keeps the service-role key server-side only.

## Schema

All objects live in the private `sync` schema; no `public` helpers are needed because the
RPCs stay in `sync` and are exposed through PostgREST.

| Object                | Purpose                                                                                |
| --------------------- | -------------------------------------------------------------------------------------- |
| `sync.records`        | One row per synced record: stable `record_key`, HLC, tombstone, payload, `server_seq`. |
| `sync.setting_fields` | Per-field merge for `app_settings`/`provider_settings` (shareable keys only).          |
| `sync.devices`        | Per-account cursor and last-seen time; never synced.                                   |
| `sync.accounts`       | One row per invited user; `generation` guards a pending outbox.                        |
| `sync.invites`        | SHA-256 code hash, creator, expiry, single use.                                        |
| `sync.usage`          | RLS-scoped bytes/rows per user/table for the 500 MB free tier.                         |

Stable keys follow `08-sync.md`: UUIDs created once by a device for identities, categories,
themes, saved searches and registries; provider + manga IDs for mappings; mapping +
chapter ID for read state; identity UUID (plus category/locale/service where relevant)
for dependents. The server stores `record_key` as text and does not derive it.

`server_seq` is a global sequence assigned by the `sync.touch_row` trigger on every
insert and update. A cursor therefore sees updates, not just first inserts. Tombstones
(`deleted = true`, payload cleared) are kept 180 days by `sync.purge_tombstones()`; on a
hosted project schedule it with `pg_cron` (the function comment has the exact recipe).

## Access model

Every table has RLS enabled **and forced**; the four policies are
`user_id = auth.uid()` for select/insert/update/delete. `sync.invites` policies use
`created_by = auth.uid()` and authenticated clients get SELECT only: invite minting and
redemption go through security-definer functions. `anon` gets no schema usage or table
privileges.

The `sync` schema is listed in `api.schemas` so the pull/push/delete/redeem RPCs are
callable in one request. Tables are reachable through PostgREST too, but the same RLS
policies apply; the app should use the RPCs. `authenticated` gets exactly the DML those
RPCs and the device cursor need. The service role is used only by owner-side scripts and
maintenance.

## RPCs

| Signature                                           | Access              | Behavior                                                                                                                      |
| --------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `sync.pull(p_cursor bigint, p_limit int)`           | authenticated       | Returns `{ cursor, has_more, records, setting_fields }` for the caller, ordered by `server_seq`.                              |
| `sync.push(p_records jsonb)`                        | authenticated       | Transactional merge by `(hlc, device_id)`; returns `{ accepted, rejected, server_time }`. Older HLCs are rejected as `stale`. |
| `sync.delete_my_data()`                             | authenticated       | Deletes the caller’s rows and devices, increments `generation`, returns `{ generation }`.                                     |
| `sync.redeem_invite(p_code text)`                   | authenticated       | Validates hash, expiry and one use; creates `sync.accounts`; returns `{ invite_id, generation }`.                             |
| `sync.mint_invite(p_created_by uuid, p_expires_in)` | service role / psql | Returns a plaintext invite code once and stores only its hash.                                                                |
| `sync.purge_tombstones(p_retention interval)`       | service role / psql | Deletes tombstones older than 180 days (default).                                                                             |

`pull`/`push`/`delete_my_data` are security invoker, so RLS and the explicit
`auth.uid()` checks both apply. `redeem_invite` and the owner helpers are security
definer with `set search_path = ''` and their own authorization checks.

### Push input

Whole records:

```json
{
  "collection": "library_entries",
  "record_key": "<identity-uuid>",
  "hlc": "0000017670000000-000000",
  "device_id": "<uuid>",
  "deleted": false,
  "payload": { "progress": 0.42 }
}
```

Per-field settings:

```json
{
  "collection": "app_settings",
  "record_key": "global",
  "fields": {
    "explicitContent": {
      "hlc": "0000017670000000-000001",
      "device_id": "<uuid>",
      "value": true
    }
  }
}
```

Only fields the client schema marks shareable are sent; unmarked and device-only keys
never leave the device (S8). The server cannot know the client schema, so the client is
responsible for that filter.

## Invite-only accounts

`supabase/config.jsonc` sets `auth.enable_signup = false` (S3). The owner provisions an
auth user with the service role (for example the Admin API), then mints an invite:

```sh
# Use the service-role key or `psql` as postgres. Never from the app.
psql "$SUPABASE_DB_URL" -c "select sync.mint_invite('<owner-auth-user-uuid>', interval '7 days');"
```

The invited user signs in and calls `sync.redeem_invite('<code>')` once. A second redeem,
an expired code or an unknown code raises an error. Redeeming creates the `sync.accounts`
marker; the client then pulls and pushes.

### Client flow (the app's seam)

The client (#227) never calls sign-up. It uses the password grant with the **invite code
as the invited account's initial password**, then redeems the code once:

1. `POST /auth/v1/token?grant_type=password` with `{ email, password: <invite code> }`.
2. `POST /rest/v1/rpc/redeem_invite` with `p_code` and the returned access token. This
   marks the invite used and creates `sync.accounts`.
3. On a later sign-in the invite is already used. The seam accepts that only when the
   caller's own `sync.accounts` row exists (a second sign-in or a second device);
   otherwise it reports the code as used by someone else.
4. Tokens are refreshed through `grant_type=refresh_token` before expiry; a 401 or a
   rejected refresh signs the local sync state out and keeps local data.

Owner provisioning for the local stack:

```sh
node scripts/sync/provision-invite.mjs --email you@example.test
# prints {"email","code","userId",...}; give the person the email + code
```

The app is compiled with `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Both are public build
inputs (RLS is the boundary). With either missing, the Sync section says sync is not
configured and the app stays fully local. Never put the service-role key in a build.

## Tests

The SQL suite lives in `supabase/tests` and uses pgTAP. With the local stack running:

```sh
pnpm test:sync          # SQL suite through the database container + auth sign-up check
```

The tests create their own fixtures in a transaction and roll back, so they are safe to
run against a reset local database. `run-tests.mjs` needs no host `psql`; it pipes each
file into the database container. The auth-level check (`scripts/sync/auth-signup.mjs`)
asks the local Auth endpoint to confirm an uninvited sign-up is refused, and
`scripts/sync/postgrest-rpc.mjs` calls `sync.pull` through PostgREST with a signed JWT.

PostgREST calls the `sync` functions with `Content-Profile: sync` (or
`Accept-Profile: sync` for a GET); the default profile is `public`.

## Local decisions worth knowing

- The schema is exposed through PostgREST because the RPC contract needs it. Direct table
  access is a deliberate fallback for the device cursor (`sync.devices`) and is still
  RLS-scoped; the app should prefer RPCs for records and settings.
- No foreign keys point at `auth.users`: the migrations stay portable and the RPCs are
  the only writers. Deleting the auth user is an owner-side cleanup concern.
- HLC text is canonical and lexical; do not send free-form timestamps. The server clamps
  a wall clock more than five minutes ahead and returns the stored HLC.
- Local stack state: `supabase status` shows whether it is running. `supabase stop` removes
  the containers; no experiment containers should be left behind.
