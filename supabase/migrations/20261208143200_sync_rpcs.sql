-- Sync RPCs.
--
-- pull/push/delete_my_data are security invoker: RLS remains the boundary and each
-- function also filters by auth.uid() explicitly. redeem_invite and the owner-side
-- helpers are security definer because they touch rows the caller does not own; they
-- check auth.uid() themselves and pin an empty search_path.
--
-- HLC text is 16 zero-padded epoch milliseconds, a hyphen, then a 6-digit counter, so
-- lexical order equals clock order. The server clamps a wall clock more than five
-- minutes ahead of server time (spec S6) and returns the stored HLC to the client.

-- Pull every row (records and per-field settings) newer than the cursor, oldest first.
create or replace function sync.pull(p_cursor bigint default 0, p_limit int default 500)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_limit int;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_cursor is null or p_cursor < 0 then
    raise exception 'cursor must be >= 0' using errcode = '22023';
  end if;
  v_limit := greatest(1, least(coalesce(p_limit, 500), 1000));

  return (
    with page as (
      select r.server_seq, 'record'::text as kind, (to_jsonb(r) - 'user_id') as payload_row
      from sync.records r
      where r.user_id = v_uid and r.server_seq > p_cursor
      union all
      select s.server_seq, 'field'::text, (to_jsonb(s) - 'user_id')
      from sync.setting_fields s
      where s.user_id = v_uid and s.server_seq > p_cursor
    ),
    ordered as (
      select * from page order by server_seq limit v_limit + 1
    ),
    limited as (
      select * from ordered order by server_seq limit v_limit
    )
    select jsonb_build_object(
      'cursor', coalesce((select max(server_seq) from limited), p_cursor),
      'has_more', exists (select 1 from ordered offset v_limit),
      'records', coalesce(
        (select jsonb_agg(payload_row order by server_seq) from limited where kind = 'record'),
        '[]'::jsonb
      ),
      'setting_fields', coalesce(
        (select jsonb_agg(payload_row order by server_seq) from limited where kind = 'field'),
        '[]'::jsonb
      )
    )
  );
end;
$$;

comment on function sync.pull(bigint, int) is
  'Returns the caller''s rows with server_seq > p_cursor, ordered by server_seq, as JSON.';

revoke all on function sync.pull(bigint, int) from public;
grant execute on function sync.pull(bigint, int) to authenticated, service_role;

-- Apply a batch of records atomically, merging each by (hlc, device_id). Records
-- without `fields` are whole rows; app_settings/provider_settings use `fields` so each
-- shareable key merges independently. Invalid items are reported per item; a malformed
-- batch raises and rolls back.
create or replace function sync.push(p_records jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_item       jsonb;
  v_collection text;
  v_record_key text;
  v_hlc        text;
  v_device_text text;
  v_device_id  uuid;
  v_deleted    boolean;
  v_payload    jsonb;
  v_fields     jsonb;
  v_field_name text;
  v_field      jsonb;
  v_accepted   jsonb := '[]'::jsonb;
  v_rejected   jsonb := '[]'::jsonb;
  v_server_seq bigint;
  v_rows       integer;
  v_max_ms     bigint := (extract(epoch from now()) * 1000)::bigint + 300000;
  v_wall       bigint;
  v_counter    integer;
  v_clamped    text;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception 'p_records must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_records) > 1000 then
    raise exception 'at most 1000 records per push' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_records) loop
    if jsonb_typeof(v_item) <> 'object' then
      v_rejected := v_rejected || jsonb_build_object('reason', 'not_an_object');
      continue;
    end if;

    v_collection := v_item->>'collection';
    v_record_key := v_item->>'record_key';

    if v_collection is null or v_collection !~ '^[a-z][a-z0-9_]{0,63}$' then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'invalid_collection'
      );
      continue;
    end if;

    if v_record_key is null
       or char_length(v_record_key) < 1
       or char_length(v_record_key) > 512 then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'invalid_record_key'
      );
      continue;
    end if;

    -- Per-field path for app_settings/provider_settings.
    if v_item ? 'fields' then
      if v_collection not in ('app_settings', 'provider_settings') then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'fields_not_allowed'
        );
        continue;
      end if;

      v_fields := v_item->'fields';
      if v_fields is null or jsonb_typeof(v_fields) <> 'object' then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'invalid_fields'
        );
        continue;
      end if;
      if (select count(*) from jsonb_object_keys(v_fields)) = 0 then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'invalid_fields'
        );
        continue;
      end if;
      if (select count(*) from jsonb_object_keys(v_fields)) > 256 then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'too_many_fields'
        );
        continue;
      end if;

      for v_field_name, v_field in select key, value from jsonb_each(v_fields) loop
        if v_field_name !~ '^[A-Za-z0-9_.:-]{1,128}$' then
          v_rejected := v_rejected || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'reason', 'invalid_field'
          );
          continue;
        end if;
        if jsonb_typeof(v_field) <> 'object' then
          v_rejected := v_rejected || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'reason', 'invalid_field_value'
          );
          continue;
        end if;

        v_hlc := v_field->>'hlc';
        v_device_text := v_field->>'device_id';
        if v_hlc is null or v_hlc !~ '^[0-9]{16}-[0-9]{6}$' then
          v_rejected := v_rejected || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'reason', 'invalid_hlc'
          );
          continue;
        end if;
        if v_device_text is null
           or v_device_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          v_rejected := v_rejected || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'reason', 'invalid_device_id'
          );
          continue;
        end if;
        v_device_id := v_device_text::uuid;

        v_wall := substring(v_hlc from 1 for 16)::bigint;
        v_counter := substring(v_hlc from 18 for 6)::int;
        if v_wall > v_max_ms then
          v_wall := v_max_ms;
        end if;
        v_clamped := lpad(v_wall::text, 16, '0') || '-' || lpad(v_counter::text, 6, '0');

        v_server_seq := null;
        insert into sync.setting_fields as f (
          user_id, collection, record_key, field, hlc, device_id, value, updated_at
        )
        values (
          v_uid, v_collection, v_record_key, v_field_name, v_clamped, v_device_id,
          v_field->'value', now()
        )
        on conflict (user_id, collection, record_key, field) do update
          set hlc = excluded.hlc,
              device_id = excluded.device_id,
              value = excluded.value,
              updated_at = excluded.updated_at
          where (excluded.hlc, excluded.device_id) > (f.hlc, f.device_id)
        returning server_seq into v_server_seq;
        get diagnostics v_rows = row_count;

        if v_rows > 0 then
          v_accepted := v_accepted || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'hlc', v_clamped,
            'server_seq', v_server_seq
          );
        else
          v_rejected := v_rejected || jsonb_build_object(
            'collection', v_collection,
            'record_key', v_record_key,
            'field', v_field_name,
            'reason', 'stale'
          );
        end if;
      end loop;
      continue;
    end if;

    -- Whole-record path.
    if v_collection in ('app_settings', 'provider_settings') then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'fields_required'
      );
      continue;
    end if;
    if v_collection not in (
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
    ) then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'unsupported_collection'
      );
      continue;
    end if;

    v_hlc := v_item->>'hlc';
    if v_hlc is null or v_hlc !~ '^[0-9]{16}-[0-9]{6}$' then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'invalid_hlc'
      );
      continue;
    end if;

    v_device_text := v_item->>'device_id';
    if v_device_text is null
       or v_device_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'invalid_device_id'
      );
      continue;
    end if;
    v_device_id := v_device_text::uuid;

    if v_item ? 'deleted' then
      if jsonb_typeof(v_item->'deleted') <> 'boolean' then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'invalid_deleted'
        );
        continue;
      end if;
      v_deleted := (v_item->>'deleted')::boolean;
    else
      v_deleted := false;
    end if;

    if (v_item ? 'payload') and jsonb_typeof(v_item->'payload') <> 'null' then
      if jsonb_typeof(v_item->'payload') <> 'object' then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'invalid_payload'
        );
        continue;
      end if;
      v_payload := v_item->'payload';
      if octet_length(v_payload::text) > 1048576 then
        v_rejected := v_rejected || jsonb_build_object(
          'collection', v_collection,
          'record_key', v_record_key,
          'reason', 'payload_too_large'
        );
        continue;
      end if;
    else
      v_payload := null;
    end if;

    -- A tombstone carries no payload (spec S9: deleting sync data removes content).
    if v_deleted then
      v_payload := null;
    end if;

    v_wall := substring(v_hlc from 1 for 16)::bigint;
    v_counter := substring(v_hlc from 18 for 6)::int;
    if v_wall > v_max_ms then
      v_wall := v_max_ms;
    end if;
    v_clamped := lpad(v_wall::text, 16, '0') || '-' || lpad(v_counter::text, 6, '0');

    v_server_seq := null;
    insert into sync.records as r (
      user_id, collection, record_key, hlc, device_id, deleted, deleted_at, payload, updated_at
    )
    values (
      v_uid, v_collection, v_record_key, v_clamped, v_device_id, v_deleted,
      case when v_deleted then now() else null end, v_payload, now()
    )
    on conflict (user_id, collection, record_key) do update
      set hlc = excluded.hlc,
          device_id = excluded.device_id,
          deleted = excluded.deleted,
          deleted_at = excluded.deleted_at,
          payload = excluded.payload,
          updated_at = excluded.updated_at
      where (excluded.hlc, excluded.device_id) > (r.hlc, r.device_id)
    returning server_seq into v_server_seq;
    get diagnostics v_rows = row_count;

    if v_rows > 0 then
      v_accepted := v_accepted || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'hlc', v_clamped,
        'server_seq', v_server_seq
      );
    else
      v_rejected := v_rejected || jsonb_build_object(
        'collection', v_collection,
        'record_key', v_record_key,
        'reason', 'stale'
      );
    end if;
  end loop;

  return jsonb_build_object(
    'accepted', v_accepted,
    'rejected', v_rejected,
    'server_time', now()
  );
end;
$$;

comment on function sync.push(jsonb) is
  'Transactional merge of a batch by (hlc, device_id); returns accepted entries with the stored HLC and rejected entries.';

revoke all on function sync.push(jsonb) from public;
grant execute on function sync.push(jsonb) to authenticated, service_role;

-- Delete only the caller's server rows and bump their account generation so a pending
-- outbox elsewhere stops and asks instead of restoring the data (spec S9).
create or replace function sync.delete_my_data()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_gen bigint;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  delete from sync.records where user_id = v_uid;
  delete from sync.setting_fields where user_id = v_uid;
  delete from sync.devices where user_id = v_uid;

  insert into sync.accounts as a (user_id, generation)
  values (v_uid, 1)
  on conflict (user_id) do update
    set generation = a.generation + 1,
        updated_at = now()
  returning a.generation into v_gen;

  return jsonb_build_object('generation', v_gen);
end;
$$;

comment on function sync.delete_my_data() is
  'Deletes the caller''s records, setting fields and devices, then increments their account generation.';

revoke all on function sync.delete_my_data() from public;
grant execute on function sync.delete_my_data() to authenticated, service_role;

-- Owner-side invite minting. Not callable by authenticated clients: grant it only to
-- the service role (or run it as postgres in psql). The plaintext code is returned once.
create or replace function sync.mint_invite(
  p_created_by uuid,
  p_expires_in interval default interval '7 days'
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if p_created_by is null then
    raise exception 'created_by is required' using errcode = '22023';
  end if;
  if p_expires_in is null or p_expires_in <= interval '0' then
    raise exception 'expiry must be in the future' using errcode = '22023';
  end if;

  v_code := encode(extensions.gen_random_bytes(32), 'hex');
  insert into sync.invites (code_hash, created_by, expires_at)
  values (
    encode(extensions.digest(v_code, 'sha256'), 'hex'),
    p_created_by,
    now() + p_expires_in
  );
  return v_code;
end;
$$;

comment on function sync.mint_invite(uuid, interval) is
  'Owner helper: creates an invite and returns its plaintext code once. Service role only.';

revoke all on function sync.mint_invite(uuid, interval) from public;
grant execute on function sync.mint_invite(uuid, interval) to service_role;

-- Redeem an invite once. Sign-in itself is provisioned by the owner with the service
-- role; this marks the account and creates its sync.accounts marker.
create or replace function sync.redeem_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_invite sync.invites%rowtype;
  v_generation bigint;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_code is null or char_length(p_code) < 16 then
    raise exception 'invalid invite code' using errcode = '22023';
  end if;

  v_hash := encode(extensions.digest(p_code, 'sha256'), 'hex');
  select * into v_invite
  from sync.invites
  where code_hash = v_hash
  for update;

  if not found then
    raise exception 'invalid invite code' using errcode = '22023';
  end if;
  if v_invite.used_by is not null then
    raise exception 'invite already used' using errcode = '22023';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'invite expired' using errcode = '22023';
  end if;

  update sync.invites
  set used_by = v_uid, used_at = now()
  where id = v_invite.id;

  insert into sync.accounts (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  select generation into v_generation from sync.accounts where user_id = v_uid;

  return jsonb_build_object('invite_id', v_invite.id, 'generation', v_generation);
end;
$$;

comment on function sync.redeem_invite(text) is
  'Validates an invite hash, expiry and one-use, marks it used, and creates the caller''s sync.accounts row.';

revoke all on function sync.redeem_invite(text) from public;
grant execute on function sync.redeem_invite(text) to authenticated, service_role;

-- Tombstones live 180 days (spec lifecycle). Call from pg_cron on a hosted project:
--   select cron.schedule('purge-sync-tombstones', '0 3 * * *',
--     $cron$select sync.purge_tombstones()$cron$);
create or replace function sync.purge_tombstones(
  p_retention interval default interval '180 days'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  if p_retention is null or p_retention < interval '1 day' then
    raise exception 'retention must be at least one day' using errcode = '22023';
  end if;

  delete from sync.records
  where deleted and deleted_at < now() - p_retention;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function sync.purge_tombstones(interval) is
  'Maintenance: removes tombstones older than the retention (180 days by default). Service role only.';

revoke all on function sync.purge_tombstones(interval) from public;
grant execute on function sync.purge_tombstones(interval) to service_role;
