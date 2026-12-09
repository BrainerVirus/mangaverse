-- Sync hardening from the #501 audit (SEC-SYNC-1, SEC-SYNC-2, SEC-SYNC-3).
--
-- 1. The `sync.accounts` marker is the invite/provisioning gate. A client must never be
--    able to recreate the marker after the owner deletes it to revoke sync access, so
--    only service-role provisioning (scripts/sync/provision-invite.mjs) and the
--    security-definer `sync.redeem_invite` (dormant since #482) may insert it.
-- 2. `generation` is a server-owned fencing token: `sync.delete_my_data()` is its only
--    writer. Other account columns keep their UPDATE grant for ordinary owner-scoped
--    rows, but a client UPDATE that names `generation` is refused at the column privilege.
-- 3. `sync.push` rejects an aggregate batch above 8 MiB before it locks the account or
--    writes anything. The client chunks by 500 records; real metadata payloads are a few
--    KiB, so 8 MiB leaves ~16 KiB per record of headroom while cutting the work a single
--    RPC can drive from the 1 GiB worst case to at most 8 MiB.

-- SEC-SYNC-1: marker insert is service-role-only. Owner select/update/delete stay.
drop policy if exists accounts_insert_own on sync.accounts;
revoke insert on table sync.accounts from authenticated;

-- SEC-SYNC-2: generation is server-owned. Revoke the table-wide UPDATE grant and give
-- it back per column, excluding `generation`. The owner policy still scopes the row.
revoke update on table sync.accounts from authenticated;
grant update (user_id, created_at, updated_at) on table sync.accounts to authenticated;

-- delete_my_data previously relied on the caller's UPDATE grant. It is now the only
-- generation writer, so it runs as the owner and filters explicitly by auth.uid().
create or replace function sync.delete_my_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_gen bigint;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- Lock the account before touching data, in the same order as push.
  update sync.accounts
  set generation = generation + 1,
      updated_at = now()
  where user_id = v_uid
  returning generation into v_gen;
  if not found then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;

  delete from sync.records where user_id = v_uid;
  delete from sync.setting_fields where user_id = v_uid;
  delete from sync.devices where user_id = v_uid;

  return jsonb_build_object('generation', v_gen);
end;
$$;

comment on function sync.delete_my_data() is
  'Atomically bumps the caller''s account generation and deletes their records, setting fields and devices. The only generation writer.';

revoke all on function sync.delete_my_data() from public;
grant execute on function sync.delete_my_data() to authenticated, service_role;

-- SEC-SYNC-3: aggregate per-push byte cap. `octet_length(p_records::text)` is the
-- canonical serialized size, so a compressible or whitespace-padded request cannot slip
-- under it, and it matches the per-record payload measure already used below. On the
-- local stack a 9-record 9.36 MB batch measured the same with pg_column_size and
-- octet_length(text), so the text measure is not inflating relative to the stored datum.
create or replace function sync.push(p_records jsonb, p_generation bigint)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_generation bigint;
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
  -- 8 MiB: 500-record chunks with ~16 KiB per record of headroom. Reject before the
  -- account lock and before any insert/update, so an over-cap batch writes nothing.
  if octet_length(p_records::text) > 8388608 then
    raise exception 'push batch exceeds the 8 MiB limit' using errcode = 'SG002';
  end if;

  -- Conflicts with delete_my_data's account update. Keep the lock until commit
  -- so a successful check cannot be followed by a write after the deletion.
  select generation into v_generation
  from sync.accounts where user_id = v_uid
  for no key update;
  if not found then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  if p_generation is distinct from v_generation then
    raise exception 'sync account generation mismatch'
      using errcode = 'SG001', detail = v_generation::text;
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

comment on function sync.push(jsonb, bigint) is
  'Merges a batch by (hlc, device_id) at the caller''s generation. SG001 rejects a generation mismatch; SG002 rejects a batch over 8 MiB; both reject the entire batch before any write.';

revoke all on function sync.push(jsonb, bigint) from public;
grant execute on function sync.push(jsonb, bigint) to authenticated, service_role;
