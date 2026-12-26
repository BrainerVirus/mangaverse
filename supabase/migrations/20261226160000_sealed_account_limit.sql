-- Per-account byte limit on the encrypted store (#879, ruling my4kfjw4-7291bad7119e).
--
-- The free Supabase database is 500 MB shared across every account. Without a per-account cap,
-- one account (or a mailbox compromise using sync.start_over() to accumulate up to 5 waiting
-- copies) could fill the database and stop sync for everyone.
--
-- Enforced inside sync.push_sealed() under the account lock, counting every row of the account
-- across both the current key and waiting copies. Raises SG009 (DETAIL = limit in bytes) and
-- rolls back the batch whenever a push would both exceed the limit and increase total bytes.
-- Deletions of existing rows and replacements with smaller or equal payloads never increase
-- total bytes and therefore continue to work even when the account is at or over the limit.
--
-- Default: 32 MiB (33,554,432 bytes). Stored in sync.sealed_limits so the owner can tune it
-- after measuring real accounts on nightly with sync.usage via sync.set_sealed_account_byte_limit().

create table sync.sealed_limits (
  singleton          boolean primary key default true,
  account_byte_limit bigint not null default 33554432,
  updated_at         timestamptz not null default now(),
  constraint sealed_limits_singleton check (singleton),
  constraint sealed_limits_min check (account_byte_limit >= 256)
);

insert into sync.sealed_limits (singleton, account_byte_limit)
values (true, 33554432)
on conflict (singleton) do nothing;

comment on table sync.sealed_limits is
  'Owner-tunable encrypted store quotas. Single row, updated only through sync.set_sealed_account_byte_limit().';

alter table sync.sealed_limits enable row level security;
alter table sync.sealed_limits force row level security;

revoke all on table sync.sealed_limits from public, anon, authenticated, service_role;

create function sync.set_sealed_account_byte_limit(p_limit bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 256 then
    raise exception 'account byte limit must be at least 256 bytes' using errcode = '22023';
  end if;
  update sync.sealed_limits
  set account_byte_limit = p_limit, updated_at = now()
  where singleton;
  return jsonb_build_object('account_byte_limit', p_limit, 'server_time', now());
end;
$$;

comment on function sync.set_sealed_account_byte_limit(bigint) is
  'Owner-only setter for the per-account encrypted storage byte limit (checked in sync.push_sealed). Service role only.';

revoke all on function sync.set_sealed_account_byte_limit(bigint)
  from public, anon, authenticated;
grant execute on function sync.set_sealed_account_byte_limit(bigint) to service_role;

-- As in 20261224230000_sealed_store.sql, plus the per-account byte limit (SG009) enforced under
-- the account lock across all keys (current and waiting copies).
create or replace function sync.push_sealed(
  p_rows jsonb,
  p_generation bigint,
  p_key_no integer,
  p_write_proof text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_generation bigint;
  v_limit bigint;
  v_start_bytes bigint;
  v_used_bytes bigint;
  v_existing_size integer;
  v_item jsonb;
  v_tag_text text;
  v_tag bytea;
  v_hlc text;
  v_device text;
  v_body bytea;
  v_size integer;
  v_reason text;
  v_server_seq bigint;
  v_accepted jsonb := '[]'::jsonb;
  v_rejected jsonb := '[]'::jsonb;
  v_max_ms bigint := (extract(epoch from now()) * 1000)::bigint + 300000;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'at most 1000 rows per push' using errcode = '22023';
  end if;
  if octet_length(p_rows::text) > 8388608 then
    raise exception 'push batch exceeds the 8 MiB limit' using errcode = 'SG002';
  end if;

  v_generation := sync.lock_my_account();
  if p_generation is distinct from v_generation then
    raise exception 'sync account generation mismatch'
      using errcode = 'SG001', detail = v_generation::text;
  end if;
  if not exists (
    select 1 from sync.sealed_accounts where user_id = v_uid and key_no = p_key_no
  ) then
    raise exception 'not the current key number' using errcode = 'SG004';
  end if;
  perform sync.assert_write_proof(p_write_proof);

  select account_byte_limit into v_limit from sync.sealed_limits where singleton;
  v_limit := coalesce(v_limit, 33554432);

  select coalesce(sum(octet_length(body)), 0)::bigint
  into v_start_bytes
  from sync.sealed_records
  where user_id = v_uid;
  v_used_bytes := v_start_bytes;

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_tag_text := v_item ->> 'tag';
    v_tag := sync.from_base64(v_tag_text);
    if octet_length(v_tag) is distinct from 32 then
      v_rejected := v_rejected || jsonb_build_object('tag', null, 'reason', 'invalid_tag');
      continue;
    end if;
    v_hlc := v_item ->> 'hlc';
    v_device := v_item ->> 'device_id';
    v_body := sync.from_base64(v_item ->> 'body');
    v_size := coalesce(octet_length(v_body), 0);
    v_reason := case
      when v_hlc is null or v_hlc !~ '^[0-9]{16}-[0-9]{6}$' then 'invalid_hlc'
      when v_device is null
        or v_device !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then 'invalid_device_id'
      when jsonb_typeof(v_item -> 'deleted') is distinct from 'boolean' then 'invalid_deleted'
      when v_size not between 256 and 1048576 or (v_size & (v_size - 1)) <> 0 then 'invalid_body'
      when get_byte(v_body, 0) <> 1 then 'invalid_body'
      when left(v_hlc, 16)::bigint > v_max_ms then 'clock_ahead'
    end;
    if v_reason is not null then
      v_rejected := v_rejected || jsonb_build_object('tag', v_tag_text, 'reason', v_reason);
      continue;
    end if;

    select octet_length(body) into v_existing_size
    from sync.sealed_records
    where user_id = v_uid and key_no = p_key_no and tag = v_tag;

    v_server_seq := null;
    insert into sync.sealed_records as s (
      user_id, tag, hlc, device_id, deleted, deleted_on, key_no, body, server_seq
    )
    values (
      v_uid, v_tag, v_hlc, v_device::uuid, (v_item ->> 'deleted')::boolean,
      case when (v_item ->> 'deleted')::boolean then (now() at time zone 'utc')::date end,
      p_key_no, v_body, nextval('sync.server_seq')
    )
    on conflict (user_id, key_no, tag) do update
      set hlc = excluded.hlc,
          device_id = excluded.device_id,
          deleted = excluded.deleted,
          deleted_on = excluded.deleted_on,
          body = excluded.body,
          server_seq = excluded.server_seq
      where (excluded.hlc, excluded.device_id) > (s.hlc, s.device_id)
    returning server_seq into v_server_seq;

    if v_server_seq is null then
      v_rejected := v_rejected || jsonb_build_object('tag', v_tag_text, 'reason', 'stale');
    else
      v_used_bytes := v_used_bytes + v_size - coalesce(v_existing_size, 0);
      v_accepted := v_accepted
        || jsonb_build_object('tag', v_tag_text, 'server_seq', v_server_seq);
    end if;
  end loop;

  if v_used_bytes > v_limit and v_used_bytes > v_start_bytes then
    raise exception 'encrypted account storage limit exceeded'
      using errcode = 'SG009', detail = v_limit::text;
  end if;

  return jsonb_build_object(
    'accepted', v_accepted, 'rejected', v_rejected, 'server_time', now()
  );
end;
$$;

comment on function sync.push_sealed(jsonb, bigint, integer, text) is
  'Merges sealed rows by (hlc, device_id). The whole batch is refused on a wrong generation (SG001), batch size over 8 MiB (SG002), key number (SG004), write proof (SG005), or account byte limit exceeded when increasing total bytes (SG009, detail = limit in bytes); single rows are refused as stale, clock_ahead or invalid_*.';
