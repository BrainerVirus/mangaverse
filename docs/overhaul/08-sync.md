# 8. Sync - spec

## Problem

Each device holds its own library, so moving between desktop and phone means losing your place. The owner
wants light metadata and shareable settings synced, without page images.

## Decisions

| #   | Decision                                                                                                                                                         | Why                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| S1  | Local stays the source of truth. Sync is an optional background copy on Supabase.                                                                                | The app never waits on or depends on sync.                          |
| S2  | Electron works with no account. Signing in is only for sync.                                                                                                     | Keeps D2.                                                           |
| S3  | Accounts are invite-only. Public sign-up is off.                                                                                                                 | Private group, and it protects the free tier.                       |
| S4  | Row-level security on every table: a user can read, write and delete only their own rows.                                                                        | The anon key is public by design, so this is the real boundary.     |
| S5  | A local outbox is written in the same transaction as each change, and removed only once acknowledged.                                                            | Works offline, survives restarts, and never loses an edit.          |
| S6  | Merging is per record, ordered by a hybrid logical clock, with device ID breaking ties. Sync calibrates against server time and clamps timestamps too far ahead. | All devices agree, and a badly wrong clock cannot win indefinitely. |
| S7  | Reading progress reuses the existing progress ordering rules.                                                                                                    | Those rules are already tested against losing progress.             |
| S8  | Secrets, tokens and page files never sync.                                                                                                                       | Lowers risk, and pages are excluded by D4.                          |
| S9  | Show users what syncs and that the owner's project can read it. Offer delete-my-sync-data.                                                                       | Reading history is personal.                                        |
| S10 | Records sync by stable keys defined per record type below, not local row IDs.                                                                                    | Local IDs differ between devices.                                   |

### Table coverage

Every table has one classification. A new table must add itself here.

| Classification   | Tables                                                                                                                                                                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sync             | `manga_identities`, `manga_provider_mappings`, `manga_titles`, `categories`, `library_entries`, `library_category_memberships`, `chapter_read_state`, `reader_preferences`, `theme_preferences`, `themes`, `saved_searches`, `extension_registries`, `installed_extensions`, `tracking_links` (no credentials) |
| Sync, per field  | `app_settings`, `provider_settings`: each key is marked shareable or device-only in `packages/shared/src/sync/settings-policy.ts`, and unmarked keys stay on the device                                                                                                                                        |
| Rebuilt locally  | `manga_people`, `manga_tags`, `manga_tag_memberships`, `chapters`, `chapter_pages`: refetched from the provider                                                                                                                                                                                                |
| Device-only      | `cache_entries`, `reading_history`, `search_history`, `migration_jobs`, `migration_history`, `extension_logs`                                                                                                                                                                                                  |
| Sync bookkeeping | `sync_state`: holds cursors, device ID and clock; extended by this work and never itself synced                                                                                                                                                                                                                |

Cover image bytes, downloads and file paths stay on the device. Reading history is device-only in the first
release, because progress covers the need and history grows quickly.

The content-language choice is one shareable field, `app_settings.contentLanguages`, whose value is the whole
atomic `ContentSelection` (`all`, or an ordered `only` list) — never a kind field plus a list that could arrive
separately. The legacy `preferredLanguages` array stays device-only and is ignored on pull, so an older client
cannot restore a competing list over the atomic value. On the provider side only the host-owned
`provider_settings.contentSelection` field (`inherit`, `all`, or `only <languages>`) is shareable; a manifest
cannot declare a shareable key. Pulled values are validated before they are merged into the settings record: a
malformed value, and a retired or unshared key, is recorded as seen and dropped instead of being merged, so it
cannot replay on every pull and one bad field cannot poison the whole blob. Provider enablement, health, credentials and rate limits stay local.

### Sync completeness contract (S16)

- **Chapter read-state keying and aliases.** Writers key `chapter_read_state` by the mapping plus
  `release_id` when present (`chapterReadStateKey(providerId, providerMangaId, releaseId)`), falling
  back to the raw `providerChapterId` only for unresolved legacy rows. The payload carries the
  stable `releaseId` (when present) alongside the raw `providerChapterId`, including first-upload
  snapshot rows (raw-only legacy rows omit `releaseId`). Apply collects every present id — payload
  `releaseId`, key third component (era-ambiguous: pre-S8 raw key or S8/S8s2 release key), payload
  `providerChapterId` — and resolves each against local chapters by release and by raw. It attaches
  only when every present id is consistent with **one** local chapter: ids resolving to different
  chapters, a key third component that matches neither that chapter's release nor its raw id, a
  payload-release vs key-release disagreement, or an unresolved raw divergence are held pending
  with no write and no echo. It never matches by display number and never retargets a chapter
  resolved to another release; a legacy raw key from before a raw-id change that matches neither
  current id is in the documented diverged-neither-match held class. HLC ordering is checked across
  every alias key of that local chapter, so a tombstone at the release key blocks a stale raw-key
  replay and vice versa. **Equal-HLC alias conflicts are not held:** they resolve by the S6 total
  order `(hlc, device_id)` exactly like the server merge (higher device id wins, lower skips, same
  device keeps its first value); held applies only to unknown/conflicting target resolution.
  **Bounded residual:** when a pre-S8 client and an S16 client both write the same diverged chapter,
  the server can retain both the legacy raw-id row and the canonical release-id row (read-state
  collection only); local clients collapse them to one chapter/read-state row and progress ordering
  picks the value. No other collection has an alias key, and the extra row disappears when the old
  client upgrades or the account data is deleted.
- **First-upload seeding.** `enqueueLocalSnapshot` expands every shareable source with the same
  validation a live edit uses: the global `app_settings` blob into its shareable fields (adapting a
  pre-S8 `preferredLanguages`-only blob to the atomic `contentLanguages`), and every
  `provider_settings` record into its host-owned `contentSelection` field (reading the shared legacy
  adapter so an upgraded profile's current selection uploads first). The upload preview counts
  provider setting fields too; manifests still cannot widen the allowlist.
- **Tombstones and deletion.** Whole-record deletes travel as server tombstones with a null payload;
  `chapter_read_state` tombstones delete by the key's mapping plus release/raw id, not a payload id.
  Per-field setting deletes travel as a `value: null` field at a newer HLC: app fields reset to their
  canonical default inside a still-valid blob (never writing null into the blob), and provider fields
  are dropped in place while local label/enablement/health settings stay. Uninstalling a source
  enqueues that provider-selection tombstone in the same transaction; it never installs or removes a
  source on another device. `manga_titles` and `tracking_links` tombstones delete by their composite
  keys. Stale replica replays at an older HLC are rejected by the server's `(hlc, device_id)` compare
  and skipped by the client's per-field/alias state. Tombstone retention (180 days),
  `purge_tombstones` and S5 revocation/delete-my-data semantics are untouched.
- **Account change.** Bookkeeping tables (`sync_state`, `sync_outbox`, `sync_acked`, `sync_pending`,
  `sync_setting_state`) are scoped by account id; a second account's first upload never pushes the
  previous account's outbox, pending rows or setting state, and choosing `remove-previous` clears only
  that account's bookkeeping while the device library and device-local S13 trust state
  (`extensions.catalog.trust-state`, unmarked) stay. An explicit upload still uploads the device's
  local library under the new account; that is the user's chosen consent.
- **Old-client replay bounds.** Pre-S8 raw-id `chapter_read_state` rows attach through the raw/backfill
  path; S8/S8s2 release-keyed rows with only the raw id attach by key. Pre-S8 legacy
  `preferredLanguages` app/provider fields and malformed or unknown selection shapes are recorded as
  seen and dropped, never merged or replayed. Forward bound: a pre-S8 client cannot attach a record
  whose raw id diverges from its stored raw id (it holds it), and pre-S8s2 clients cannot read the
  atomic selection shapes or null field tombstones (they hold/ignore them), mirroring the S8s2/S11
  forward-compatibility posture. Held `sync_pending` rows drain on the next pass after upgrade.
- **Not in this slice.** The `saved_searches`, `extension_registries` and `installed_extensions`
  portable metadata projection and local desired-membership intent cache from proposal §S16 remain
  unimplemented and are still held on pull rather than dropped; they wait for the remaining catalog
  identity/install flow rather than shipping raw manifests or authority.

### Identity and references

| Record                                                         | Stable key                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Manga identity, category, custom theme, saved search, registry | UUID created once by the device that made it                                          |
| Provider mapping                                               | Provider ID plus provider manga ID, pointing to an identity UUID                      |
| Chapter read state                                             | Mapping key plus the stable provider release ID, so it can arrive before chapter rows |
| Library entry, overrides                                       | Identity UUID                                                                         |
| Category membership                                            | Identity UUID plus category UUID                                                      |
| Installed extension                                            | Provider ID                                                                           |
| Alternate title                                                | Identity UUID plus locale plus value                                                  |
| Tracking link                                                  | Identity UUID plus service                                                            |
| Reader or theme preferences                                    | Row ID: the global ID, or the per-title ID derived from identity UUID                 |
| App setting                                                    | Setting key                                                                           |
| Provider setting                                               | Provider ID plus setting key                                                          |

- **Same manga added on two devices:** both create an identity with the same mapping key. The lowest UUID
  wins on every device, and the other identity becomes a redirect to it, so dependents remap automatically.
- **Merge:** mappings move to the kept identity, and the old identity becomes a redirect.
- **Split:** the mapping moves to a new identity UUID, with its dependents following the existing unmerge rules.
- **Order:** identities, mappings, then dependents. A device holds a dependent until its parent arrives.
- A provider synced to the website but not approved there shows as unavailable, and its metadata remains.

### Lifecycle

- **First sign-in:** union local data with the account after showing what will upload.
- **Other account on the same device:** never merge silently. Sync state is per account, and the user chooses to
  keep local data unsynced, upload it, or remove it.
- **Tombstones:** kept 180 days. Each local row records whether it has ever reached the server.
- **Device offline past retention:** it runs a reset comparison. A row that once reached the server and is now
  missing was deleted, unless edited locally since its last sync, in which case the edit is kept and uploaded
  as a restore. A row that never reached the server is new and uploads.
- **Delete-my-sync-data:** deletes the server rows, clears this device's outbox, and increments an account
  generation. Each push batch carries the generation observed at the start of the pass. The server
  checks it under the same account lock as deletion, so a batch either commits before deletion or
  is rejected without writes. A device that sees a newer generation stops until the user opts to upload again.
- **Logging out:** local data stays and the outbox is held per account. A separate action removes local data.

### Free-tier limits

Supabase free gives 500 MB, and projects pause after a week of inactivity. A paused project delays sync but
never affects local use. Chapter read state is the largest table, so measure bytes per user early and store
it compactly if needed.

### End-to-end encryption (in progress, #764)

The owner decided on 2026-12-24 that account data must be readable only by its person. Until the encrypted
store ships, S9 still describes what the server can read. The format is in `packages/db/src/sync/sealed/` and
the server side in [`supabase/README.md`](../../supabase/README.md#encrypted-store). The app syncs an account through
the encrypted store once it has a key. No screen makes or opens a key yet (E4) and existing rows are not moved yet
(E5), so accounts still use the readable store.

- **Account key:** 32 random bytes. HKDF-SHA-256 derives the row key, the tag key and the write proof from
  it. No key depends on a web address, a password or an email, so none of those can open or lose the data.
- **Row:** version byte, 12-byte nonce, AES-256-GCM ciphertext and tag. The whole body is 256 B, 512 B or
  1 KiB, doubling to 1 MiB. The account, key number, row tag, clock, device and deleted flag are
  authenticated with it.
- **Row tag:** HMAC-SHA-256 of collection, record key and field. A deletion seals those three names and no
  value, because a tag cannot be turned back into its record.
- **Key slots:** the account key wrapped by the recovery code or by a one-time secret between two devices.
- **Recovery code:** 128 random bits and a 12-bit check, in seven groups of four. Never stored or emailed.
- **Write proof:** the server keeps its hash and refuses changes and deletions without it. A sign-in alone can
  only start over, which keeps the old copy for 7 days for any device that still has the key.
- **Devices:** the server no longer keeps their names or platforms, and knows the day each was last seen. In an
  encrypted account each device shares its name as an encrypted row; before that, a device only knows its own name.
- **Choosing the store:** a device asks `sync.key_state` before it sends anything. Once it has seen an account
  encrypted, or a key number, it refuses a server that says otherwise.
- **Key on a device:** the desktop vault, or on the web IndexedDB with keys no script can read. Not in the library
  database, which is backed up and exported. An ended session keeps the key; signing out or deleting the synced
  data removes it.
- **Clock too far ahead:** the server cannot rewrite a sealed row, so it refuses it. The device corrects its waiting
  edits by how far ahead it is, keeps their order, and sends them once more.
- **Rows that do not open:** left out. The device reads the account from the start again when the app learns a newer
  format.

## Behavior

- Given a user never signs in, When they use the app, Then no sync request is made and nothing is reduced.
- Given a title added on desktop, When the phone syncs, Then the title appears with progress and no page images.
- Given chapter state arriving before its chapter, When chapters are fetched, Then the state attaches and shows.
- Given changes made offline, When the network returns, Then they sync without user action.
- Given the app dies after a change, When it reopens, Then the outbox still sends that change.
- Given the same record changed on two devices with skewed clocks, When they sync, Then both converge on the same value.
- Given a title removed on one device, When another syncs, Then it is removed there and does not come back.
- Given a device offline past tombstone retention, When it returns, Then unedited deleted records stay deleted, locally edited ones are restored, and new ones upload.
- Given a device clock far ahead, When it syncs, Then its timestamps are clamped and it cannot permanently win.
- Given the same manga added independently on two devices, When they sync, Then one identity remains and all dependents point to it.
- Given categories created on two devices with the same name, When they sync, Then both stay, as separate records.
- Given reading progress on two devices, When they sync, Then the existing ordering rules choose and no newer progress is lost.
- Given a device-only or unmarked setting, When syncing, Then it is neither sent nor overwritten.
- Given user A's token, When it reads, writes or deletes user B's rows, Then all are refused; tests cover every synced table.
- Given Supabase is paused or down, When the app runs, Then local use is unaffected and sync waits quietly.
- Given an uninvited sign-up, When attempted, Then it is refused.
- Given a first sign-in with local data, When it starts, Then the user sees what will upload before anything is sent.
- Given a second account on a device, When it signs in, Then the first account's data is not uploaded without a choice.
- Given logging out, When finished, Then local data stays, with a separate action to remove it from the device.
- Given delete-my-sync-data with a pending outbox elsewhere, When that device returns, Then it stops and asks, and the data is not restored.
- Given a synced row with an older schema, When a device reads it, Then it migrates or is held without data loss.
- Given two devices name the same release with different raw chapter ids, When progress syncs, Then both attach it to the release's chapter with no duplicate rows, and a deleted progress tombstone blocks stale replays under either alias.
- Given a first upload with provider language selections, When the preview and upload run, Then every current provider selection is included as one atomic field, with no credentials or device-only keys.
- Given a deleted app or provider setting, When another device pulls it, Then it resets/drops only that field at the newer HLC and keeps the rest of the blob and device-local settings intact; uninstall removes the shared provider selection without touching installs elsewhere.
- Given a different account signs in on an initialized device, When it syncs, Then the previous account's bookkeeping is never pushed or drained under the new account, and device-local trust state stays local.

## Out of scope

Syncing page images, reading history in the first release, shared libraries between users, end-to-end
encryption in the first release, and real-time collaboration.
