-- Sync schema for the optional Supabase copy of local-first data.
-- Local SQLite remains the source of truth (docs/overhaul/08-sync.md, S1).
--
-- The schema is private (not a source of truth) and every table has forced RLS. The
-- client contract lives in packages/shared/src/sync-contract.ts; the local workflow and
-- invite helper are documented in supabase/README.md.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists sync;
comment on schema sync is
  'Server-side copy for optional cross-device sync. Local data stays authoritative.';

-- One global revision counter. Every accepted write gets a fresh value so a device
-- pulling with a cursor sees updates, not only first inserts.
create sequence if not exists sync.server_seq as bigint start with 1;

-- Accounts: one row per invited user. `generation` guards a pending outbox after
-- delete-my-sync-data: devices that see a newer generation stop and ask.
create table sync.accounts (
  user_id    uuid primary key default auth.uid(),
  generation bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounts_generation_nonnegative check (generation >= 0)
);

comment on table sync.accounts is
  'Per-user account state. The generation is bumped by sync.delete_my_data().';

-- Invites: public sign-up is off; only hashes are stored. The owner mints an invite
-- with the service role (sync.mint_invite) and the invited user redeems it once.
create table sync.invites (
  id         uuid primary key default gen_random_uuid(),
  code_hash  text not null unique,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by    uuid,
  used_at    timestamptz,
  constraint invites_code_hash_format check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint invites_used_pair check ((used_by is null) = (used_at is null)),
  constraint invites_expiry_after_creation check (expires_at > created_at)
);

comment on table sync.invites is
  'Invite-only provisioning. Only a SHA-256 hash of the code is stored; redeem creates sync.accounts.';

-- Per-account device liveness and last acknowledged cursor. Never synced itself.
create table sync.devices (
  user_id   uuid not null default auth.uid(),
  device_id uuid not null,
  cursor    bigint not null default 0,
  last_seen timestamptz not null default now(),
  primary key (user_id, device_id),
  constraint devices_cursor_nonnegative check (cursor >= 0)
);

comment on table sync.devices is
  'Cursors and last-seen timestamps for the user''s devices. Never synced.';

-- One row per synced record. `payload` is the record's portable projection; page
-- images, credentials and other device-only data never reach this table.
create table sync.records (
  user_id    uuid not null default auth.uid(),
  collection text not null,
  record_key text not null,
  hlc        text not null,
  device_id  uuid not null,
  deleted    boolean not null default false,
  deleted_at timestamptz,
  payload    jsonb,
  updated_at timestamptz not null default now(),
  server_seq bigint not null,
  primary key (user_id, collection, record_key),
  constraint records_server_seq_key unique (server_seq),
  constraint records_collection_format check (collection ~ '^[a-z][a-z0-9_]{0,63}$'),
  constraint records_collection_known check (
    collection in (
      'manga_identities',
      'manga_provider_mappings',
      'manga_titles',
      'categories',
      'library_entries',
      'library_category_memberships',
      'chapter_read_state',
      'reader_preferences',
      'theme_preferences',
      'themes',
      'saved_searches',
      'extension_registries',
      'installed_extensions',
      'tracking_links'
    )
  ),
  constraint records_record_key_length check (char_length(record_key) between 1 and 512),
  constraint records_hlc_format check (hlc ~ '^[0-9]{16}-[0-9]{6}$'),
  constraint records_deleted_pair check (
    (deleted and deleted_at is not null) or (not deleted and deleted_at is null)
  ),
  constraint records_payload_shape check (
    payload is null
    or (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 1048576)
  )
);

comment on table sync.records is
  'One row per synced record. Tombstones (deleted = true) are kept for 180 days by sync.purge_tombstones().';
comment on column sync.records.hlc is
  'Canonical HLC text: 16-digit wall-clock milliseconds, a hyphen, and a 6-digit counter. Lexical order equals clock order.';
comment on column sync.records.server_seq is
  'Server revision assigned by the sync.touch_row trigger on every insert/update, so cursors see updates.';

create index records_user_seq_idx on sync.records (user_id, server_seq);
create index records_tombstone_idx on sync.records (deleted_at) where deleted;

-- Per-field merge for app_settings/provider_settings. Only fields the client marks
-- shareable are pushed; device-only and unmarked keys never leave the device.
create table sync.setting_fields (
  user_id    uuid not null default auth.uid(),
  collection text not null,
  record_key text not null,
  field      text not null,
  hlc        text not null,
  device_id  uuid not null,
  value      jsonb,
  updated_at timestamptz not null default now(),
  server_seq bigint not null,
  primary key (user_id, collection, record_key, field),
  constraint setting_fields_server_seq_key unique (server_seq),
  constraint setting_fields_collection check (
    collection in ('app_settings', 'provider_settings')
  ),
  constraint setting_fields_record_key_length check (char_length(record_key) between 1 and 512),
  constraint setting_fields_field_format check (field ~ '^[A-Za-z0-9_.:-]{1,128}$'),
  constraint setting_fields_hlc_format check (hlc ~ '^[0-9]{16}-[0-9]{6}$')
);

comment on table sync.setting_fields is
  'Per-field sync for app_settings/provider_settings. The client sends only keys its schema marks shareable.';
comment on column sync.setting_fields.server_seq is
  'Server revision assigned by the sync.touch_row trigger on every insert/update.';

create index setting_fields_user_seq_idx on sync.setting_fields (user_id, server_seq);

-- Assign a fresh revision and server timestamp on every write. Runs as the owner so
-- the client never needs sequence privileges; the trigger is not callable directly.
create or replace function sync.touch_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.server_seq := nextval('sync.server_seq');
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function sync.touch_row() from public;

create trigger records_touch
  before insert or update on sync.records
  for each row execute function sync.touch_row();

create trigger setting_fields_touch
  before insert or update on sync.setting_fields
  for each row execute function sync.touch_row();

-- Bytes per user and table, for the 500 MB free-tier budget. security_invoker makes
-- the view obey the caller's RLS policies instead of the view owner's privileges.
create view sync.usage with (security_invoker = true) as
select
  user_id,
  'records'::text as table_name,
  count(*)::bigint as row_count,
  coalesce(sum(octet_length(payload::text)), 0)::bigint as payload_bytes
from sync.records
group by user_id
union all
select
  user_id,
  'setting_fields'::text as table_name,
  count(*)::bigint as row_count,
  coalesce(sum(octet_length(value::text)), 0)::bigint as payload_bytes
from sync.setting_fields
group by user_id;

comment on view sync.usage is
  'Approximate payload bytes per user and table. RLS-scoped; use it to watch the free-tier 500 MB.';
