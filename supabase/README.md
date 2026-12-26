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

| Object                                   | Purpose                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| `sync.records`                           | One row per synced record: stable `record_key`, HLC, tombstone, payload, `server_seq`. |
| `sync.setting_fields`                    | Per-field merge for `app_settings`/`provider_settings` (shareable keys only).          |
| `sync.devices`                           | Per-account cursor and last-seen day; never synced.                                    |
| `sync.accounts`                          | One row per provisioned user; `generation` guards a pending outbox.                    |
| `sync.invites`                           | Invite links: account, expiry and, while the link is open, its token's SHA-256 hash.   |
| `sync.catalogs`                          | Signed source catalogues by channel and revision; reached only through the two RPCs.   |
| `sync.sealed_records` and the key tables | The encrypted store, not used by the app yet (see below).                              |
| `sync.usage`                             | RLS-scoped bytes/rows per user/table for the 500 MB free tier.                         |

Stable keys follow `08-sync.md`: UUIDs created once by a device for identities, categories,
themes, saved searches and registries; provider + manga IDs for mappings; mapping +
chapter ID for read state; identity UUID (plus category/locale/service where relevant)
for dependents. The server stores `record_key` as text and does not derive it.

`server_seq` is a global sequence assigned by the `sync.touch_row` trigger on every
insert and update. A cursor therefore sees updates, not just first inserts. Tombstones
(`deleted = true`, payload cleared) are kept 180 days by `sync.purge_tombstones()`; on a
hosted project schedule it with `pg_cron` (the function comment has the exact recipe).

## Access model

Every table has RLS enabled **and forced**; the owner policies scope rows to
`user_id = auth.uid()`. `sync.accounts` keeps select/update policies and is
service-role-only on insert and delete; `sync.invites` policies use `created_by = auth.uid()` and
authenticated clients get SELECT only: invite links go through service-role functions. `anon` gets no schema usage or table privileges.

The `sync` schema is listed in `api.schemas` so the pull/push/delete RPCs are
callable in one request. Tables are reachable through PostgREST too, but the same RLS
policies apply; the app should use the RPCs. `authenticated` gets exactly the DML those
RPCs and the device cursor need. The service role is used only by owner-side scripts and
maintenance.

`sync.accounts` is the invite/provisioning gate, so its marker is **service-role-only on
insert**: only owner provisioning (`docs/invite-admin.md`) creates it; an authenticated client
cannot re-create a marker the owner deleted. `generation` is server-owned: authenticated keeps
UPDATE on the other account columns, but not on `generation`, and `sync.delete_my_data()` is its only writer.

## RPCs

| Signature                                                 | Access              | Behavior                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sync.pull(p_cursor bigint, p_limit int)`                 | authenticated       | Returns `{ cursor, has_more, records, setting_fields }` for the caller, ordered by `server_seq`.                                                                                                 |
| `sync.push(p_records jsonb, p_generation bigint)`         | authenticated       | Merges by `(hlc, device_id)` at the caller's current generation; returns `{ accepted, rejected, server_time }`. Older HLCs are rejected as `stale`; a batch over 8 MiB is rejected with `SG002`. |
| `sync.delete_my_data(p_write_proof text)`                 | authenticated       | Deletes the caller’s rows and devices, increments `generation`, returns `{ generation }`. Needs the write proof once the account has a key. Security definer; the only generation writer.        |
| `sync.mint_invite_link(p_user_id, p_code_hash, …)`        | service role        | Opens a 7-day link and closes the account's earlier one. Refuses a disabled account or one somebody has signed in to.                                                                            |
| `sync.peek_invite_link(p_code_hash)`                      | service role        | The account and expiry of an open link, or null. Changes nothing.                                                                                                                                |
| `sync.redeem_invite_link(p_code_hash)`                    | service role        | Uses an open link once and returns its account, or null.                                                                                                                                         |
| `sync.restore_invite_link(p_invite_id, p_code_hash)`      | service role        | Reopens a link that was used but could not sign anyone in.                                                                                                                                       |
| `sync.purge_tombstones(p_retention interval)`             | service role / psql | Deletes tombstones older than 180 days (default).                                                                                                                                                |
| `sync.register_session(p_device_id, p_label, p_platform)` | authenticated       | Registers/heartbeats the caller's verified session bound to one device. Ignores the label and platform. Checks marker + revocation deny-list even at registration.                               |
| `sync.list_sessions()`                                    | authenticated       | Lists only the caller's sessions (status, last-seen day, opaque `session_ref`). A revoked caller is refused.                                                                                     |
| `sync.revoke_session(p_session_id text)`                  | authenticated       | Revokes one of the caller's sessions by opaque reference; writes immutable history with server time. Idempotent.                                                                                 |
| `sync.session_state()`                                    | authenticated       | `{ status, required }` for the caller's own verified session — the broker/gateway read. Revoked is definitive; outages must fail closed.                                                         |
| `sync.set_session_access_required(p_required)`            | service role        | Flips the S5 cutover flag (see below).                                                                                                                                                           |
| `sync.purge_revoked_sessions(p_before)`                   | service role        | Only way revocation history dies; refuses a cutoff inside the 30-day retention floor.                                                                                                            |
| `sync.get_catalog(p_channel, p_known_revision)`           | authenticated       | Newest signed source catalogue of a channel, or `unchanged` / `empty` (see below). Session-gated.                                                                                                |
| `sync.publish_catalog(p_channel, p_revision, p_envelope)` | service role        | Stores a signed catalogue; `SG003` refuses a revision that is not higher.                                                                                                                        |

`pull`/`push` are security invoker, so RLS and the explicit `auth.uid()` checks both
apply. `delete_my_data` and the owner helpers are security definer with
`set search_path = ''` and their own authorization checks; `delete_my_data` runs as the
owner because `generation` is not a client-updatable column.

### Per-session access (S5) and the cutover

`sync.session_access` binds a verified `(user_id, session_id)` — derived from the JWT
claims `auth.uid()` + `auth.jwt()->>'session_id'` (`sid` accepted as the same signed
claim), never from parameters or a client-supplied device id — to one `device_id`.
`sync.session_revocations` is immutable append-only history (a trigger refuses
UPDATE/DELETE outside the retention purge) kept apart from `sync.devices` and sync
rows, so `delete_my_data`, marker disable/re-enable and device cleanup cannot
resurrect a revoked session. Neither table grants the client any DML; there are no
direct-access policies. Every privileged surface checks the session: the RLS policies
on accounts/devices/records/setting_fields (plus device binding on writes), `pull`,
`push`, `delete_my_data`, the refresh broker/desktop vault seam
(`refreshAuthSession` refuses a revoked refreshed token and fails closed on an
unreadable state), and the gateway (positive cache keyed by `(issuer, sub, sid)`,
≤30 s positive / 5 s negative, `503` on verifier outage, KV `disabled-sessions`
emergency kill).

Revoking means: that session — old JWT or refreshed JWT with the same session id —
is blocked from MangaVerse services. It does not wipe downloads, revoke the email
inbox, or delete the Supabase Auth session; this schema never edits `auth.*`.

Cutover runs in two phases. The migration ships in the registration phase
(`sync.session_cutover.required = false`): revoked registered sessions are denied,
while claimless/unregistered sessions are tolerated so stale clients keep working.
Verify hosted JWTs actually carry a stable `session_id` across refresh first — without
it, keep the flag off and use account-marker disable as the coarse control; never
substitute a client-supplied id. Once clients register on sign-in/sync, flip with
`select sync.set_session_access_required(true);` (service role): missing or
unregistered claims are then refused everywhere privileged, and stale clients must
upgrade or sign in again (a fresh OTP registers a new session). Flip back with
`false` to roll back to the registration phase.

### Encrypted store

The account's data, readable only by its person (#764). The app does not use it yet; the readable tables above stay until
every account has moved. The row and key formats are in [`08-sync.md`](../docs/overhaul/08-sync.md#end-to-end-encryption-in-progress-764).

| Object                 | Holds                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `sync.sealed_records`  | Keyed tag, clock, device id, deleted flag and day, key number, padded ciphertext, `server_seq`. Nothing else.   |
| `sync.key_slots`       | The account key, wrapped once per way of opening it.                                                            |
| `sync.sealed_accounts` | Current and highest key number, hash of the write proof, day the account moved. Survives disabling the account. |
| `sync.sealed_limits`   | Owner-tunable per-account byte limit (`account_byte_limit`, default 32 MiB). Updated via `set_sealed_account_byte_limit()`. |
| `sync.retired_keys`    | Encrypted copies that wait 7 days to be deleted. Paused while the account is disabled.                          |

A signed-in user can read their own rows and slots. Every write goes through a function, and all but `create_key` and
`start_over` ask for the **write proof**, which only a device with the key can make. So access to someone's mailbox is not
enough to damage their data. Bytes travel as base64.

| Function                                                                      | Behavior                                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `key_state()`                                                                 | Current key number, whether the account moved, key slots, waiting copies.                                                |
| `create_key(p_key_no, p_write_hash, p_recovery_slot_id, p_recovery_wrapped)`  | The first key, with its recovery slot, in one step. Of two devices that race, one gets `SG004`.                          |
| `put_key_slot(p_write_proof, …)`, `delete_key_slot(p_write_proof, p_slot_id)` | A new recovery slot replaces the old one. A transfer slot lasts 5 minutes.                                               |
| `push_sealed(p_rows, p_generation, p_key_no, p_write_proof)`                  | Same merge and batch limits as `push`, plus the per-account byte limit across current and waiting copies (`SG009`; deletions and non-increasing replacements still work when full). A clock over 5 minutes ahead is refused as `clock_ahead`, because it cannot be changed. |
| `pull_sealed(p_key_no, p_cursor, p_limit)`                                    | Rows of the current key. A page also ends at about 8 MiB.                                                                |
| `start_over(…)`                                                               | A new key without the old one. The old copy waits 7 days.                                                                |
| `cancel_start_over(p_write_proof)`                                            | Makes a waiting copy current again; the one it replaces waits 7 days in turn.                                            |
| `change_key(p_write_proof, …)`                                                | A new key, and the old copy is deleted at once. The device downloads everything first and uploads it again after.        |
| `finish_sealing(p_write_proof, p_last_seq)`                                   | Deletes the readable rows and closes the readable tables for the account.                                                |
| `purge_sealed()`                                                              | Hourly, by `pg_cron`: waiting copies after 7 days, expired transfer slots, deletion marks after 180 days.                |
| `set_sealed_account_byte_limit(p_limit)`                                      | Service role only: sets the per-account byte limit (default 32 MiB) after measuring real accounts with `sync.usage`.     |

| SQLSTATE | Meaning                                                                                       |
| -------- | --------------------------------------------------------------------------------------------- |
| `SG004`  | Not the current key, or not the next key number. Read `key_state()` again.                    |
| `SG005`  | Write proof refused.                                                                          |
| `SG006`  | The account moved; this app must be updated. Raised by the readable tables.                   |
| `SG007`  | An old app wrote after `p_last_seq` (`details` has the newest revision).                      |
| `SG008`  | More than 5 waiting copies or 20 key slots.                                                   |
| `SG009`  | Account encrypted storage limit exceeded (`details` has the byte limit). Local use continues. |

The migration creates the `pg_cron` extension and the `sync-purge-sealed` job.

### Source catalogue

The provider store reads one signed catalogue per channel (`stable`, `nightly`); format and keys are in
[`docs/source-catalog.md`](../docs/source-catalog.md). The server stores the exact envelope text and does not check
the signature: the publish script and every device do. No role has direct access to `sync.catalogs`, not even the
service role.

`sync.get_catalog` answers one of:

- `{ "status": "current", "revision", "published_at", "envelope" }`
- `{ "status": "unchanged", "revision" }`, only when `p_known_revision` equals the newest revision. A device that is
  ahead of the server gets the envelope, because that is how it receives a recovery catalogue.
- `{ "status": "empty" }`, when nothing was published on that channel.

A removed account or revoked session gets `42501`. Any signed-in account may ask for either channel; the app refuses
a catalogue that is not for its own.

`sync.publish_catalog` also refuses (`22023`) an envelope over 512 KiB, or one whose own `channel` or `revision`
differs from the parameters. Publish with the script, which first verifies the envelope with the app's code and keys:

```sh
pnpm exec turbo run build --filter=@app/extensions
node scripts/sync/publish-catalog.mjs --channel nightly --file catalog.json            # local stack
node scripts/sync/publish-catalog.mjs --hosted --channel nightly --file catalog.json   # hosted project
```

`--hosted` reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` like the provisioning script below. The script refuses
every catalogue until the owner adds the public keys to `public-keys.ts`.

Old revisions are kept. To remove a catalogue after a key leak, run this as the database owner in the SQL editor, then
publish the recovery catalogue (see [Recovering from a leak](../docs/source-catalog.md#recovering-from-a-leak)):

```sql
delete from sync.catalogs where channel = 'stable' and revision > 42; -- your last real revision
```

### Push input

Send `{ p_generation, p_records }` on each request, with the same generation for every
chunk of a sync pass. Push locks the account row before checking the generation and
keeps the lock through commit; delete bumps that row before clearing the data. A batch
that loses the race fails with PostgreSQL code `SG001` (PostgREST HTTP 400), and
`details` gives the current generation as decimal text. This rejects the entire batch,
unlike an individual `stale` HLC rejection. A missing account marker is refused with
`42501`; delete does not recreate it. Pull is read-only and returns no deleted server
rows to a request that starts after deletion commits.

A push whose serialized `p_records` exceeds **8 MiB** fails with PostgreSQL code `SG002`
(PostgREST HTTP 400, message `push batch exceeds the 8 MiB limit`) before the account lock
and before any insert or update. The whole batch is refused with nothing accepted or
acknowledged; the client reports a failed pass and does not retry. The engine chunks by
at most 500 records, so 8 MiB leaves about 16 KiB per record of headroom over real
metadata payloads (a single payload is also capped at 1 MiB by the table constraint).

The one-argument push signature is removed. Coordinate the hosted migration with the
client rollout: older clients must reload or upgrade before they can push.

`p_records` is an array containing either shape below.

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

`supabase/config.jsonc` sets `auth.enable_signup = false` (S3). Accounts stay owner-created
and invite-only; there is no public sign-up. Provisioning is a service-role procedure (the
script below or the Admin API): create the auth user with a random unshared password that
is never communicated, then insert that user's `sync.accounts` marker directly with the
service role. The marker
is what the gateway and the client check; `generation` starts at 0.

The owner can then send an invite link (`docs/invite-admin.md`). It opens the account once, within
7 days, and only until somebody has signed in to it.

### Client flow (the app's seam)

The client (#227/#481) never calls sign-up. It uses Supabase's email one-time code:

1. `POST /auth/v1/otp` with `{ email, create_user: false }`. The answer is neutral: an
   unknown address and a provisioned one both look like "a code was sent", and
   `create_user: false` means no account is ever created for an unknown address.
2. `POST /auth/v1/verify` with `{ type: 'email', email, token }` returns the session.
3. The client reads its own `sync.accounts` generation (RLS-scoped) and uses that for the
   preview/second-account flow. A missing marker refuses the session.
4. An invite link replaces steps 1 and 2 on the web: the session broker has the `accounts`
   function use the link and verifies the one-time `token_hash` it gets back.
5. Tokens are refreshed through `grant_type=refresh_token` before expiry; a 401 or a
   rejected refresh signs the local sync state out and keeps local data.

Codes, tokens and addresses never appear in logs, diagnostics or error messages.

Owner provisioning for the local stack:

```sh
node scripts/sync/provision-invite.mjs --email you@example.test
# prints {"email","userId"}; the person signs in with that email and an emailed code
```

Owner provisioning for the hosted project needs an explicit `--hosted` flag, so it can
never target the cloud by accident. It reads `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` from the environment or the gitignored repo-root `.env.local`
(environment wins); with either missing it refuses before making any call or write. The
same shared semantics apply: create or refresh the confirmed auth user with a random
unshared password, then insert its `sync.accounts` marker over PostgREST with
`Content-Profile: sync`. Only `{"email","userId"}` is printed; no key, password, code or
token ever is.

```sh
node scripts/sync/provision-invite.mjs --hosted --email you@example.test
```

The sign-in email must show the one-time code, not only a magic link. `config.jsonc`
points `auth.email.template.magic_link` at `supabase/templates/magic_link.html` (which
renders Supabase's `{{ .Token }}`), and sets `auth.email.otp_length: 6` and
`auth.email.otp_expiry: 600`; the sign-in form promises the same six-digit, ten-minute
code. The hosted project gets the same template and the same length/expiry from the SMTP
script below (`mailer_otp_length` / `mailer_otp_exp`, read back after the write). Run
`node scripts/sync/configure-hosted-smtp.mjs --check` with the owner credentials to prove
the hosted values; no hosted read-back is performed by CI. The in-repo alignment (config,
template, sign-in copy) is checked by `node scripts/check-deploy-config.mjs --otp`.

### Hosted email delivery (Resend custom SMTP)

Supabase's built-in mailer allows about 2 emails per hour, which made hosted sign-in fail
with `429 over_email_send_rate_limit`. Both hosted projects therefore send auth email through
Resend custom SMTP (#496):

| Setting                 | Value                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| SMTP host / port / user | `smtp.resend.com` / `587` / `resend`                                                                         |
| SMTP password           | the Resend API key (`RESEND_API_KEY`)                                                                        |
| From                    | nightly `MangaVerse <noreply@mangaverse.moe>`; production `noreply@cristhoferpincetti.dev` until it is moved |
| `rate_limit_email_sent` | `30` per hour on both projects (the script's default is 4)                                                   |
| OTP length / expiry     | `6` digits / `600` s (`mailer_otp_length` / `mailer_otp_exp`, from `config.jsonc`)                           |
| Magic-link template     | `supabase/templates/magic_link.html`; subject from `config.jsonc` (`auth.email.template.magic_link.subject`) |

Apply or re-apply it (idempotent) with:

```sh
node scripts/sync/configure-hosted-smtp.mjs --from <sender> --rate-limit 30
```

The exact command for each project is in [`docs/vercel-deploy.md`](../docs/vercel-deploy.md#email-sender). A Resend key only
sends from its own domain.

The script reads `RESEND_API_KEY` and `SUPABASE_URL` (the project ref is its first label;
`SUPABASE_PROJECT_REF` overrides it) from the environment or the gitignored repo-root
`.env.local`. The Management API token is `SUPABASE_ACCESS_TOKEN`, or the Supabase CLI
token from the macOS keychain (`supabase login` stores it under the service "Supabase CLI").
The From address has no default: pass `--from` or set `SMTP_FROM_EMAIL`. With any input
missing, it refuses before making a call. It writes only the SMTP fields, the rate limit,
and the magic-link subject and body (plus `external_email_enabled`, only when it is off).
It then reads `GET /v1/projects/{ref}/config/auth` back and exits non-zero unless every
value persisted. Only statuses and safe values (host, port, From, rate limit) are printed.

The rate limit must be set explicitly: enabling custom SMTP through the Management API
keeps the 2/hour limit. The script defaults to 4/hour across the project; Supabase's
per-address limits still apply. Change the project limit with `--rate-limit <n>`.

To check the live config without writing, run the same command with `--check`. To rotate
the key, create a new Resend API key with sending access, replace `RESEND_API_KEY` in
`.env.local`, re-run the script, and then revoke the old key in Resend.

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
file into the database container. `10_sealed_migration_test.sql` rebuilds the schema as it was before the
encrypted store, fills it, applies the newer migrations and rolls everything back. The auth-level check (`scripts/sync/auth-signup.mjs`)
asks the local Auth endpoint to confirm an uninvited sign-up is refused, and
`scripts/sync/postgrest-rpc.mjs` calls `sync.pull` and the catalogue RPCs through PostgREST with signed JWTs.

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
