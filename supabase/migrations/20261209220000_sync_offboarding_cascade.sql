-- Offboarding: deleting an auth user ends its sync access at once (A10, FU11).
--
-- `sync.*` has no foreign key to `auth.users`, and PostgREST checks only a token's
-- signature and expiry, so before this migration a deleted user's rows were orphaned and
-- its unexpired token kept working until `jwt_expiry`. Access is now marker-gated end to
-- end and the marker dies with the user:
--
-- 1. An AFTER DELETE trigger on `auth.users` purges the user's `sync.accounts` marker,
--    records, setting fields and devices in the deleting transaction. The marker is
--    deleted first, in the same lock order as `sync.push` and `sync.delete_my_data`, so a
--    push in flight either commits before the purge or fails on the missing marker.
-- 2. `sync.pull` refuses a caller without a marker (42501, PostgREST 403), like
--    `sync.push` already does. A deleted user's live token gets 403, not an empty 200.
-- 3. Direct inserts/updates on records, setting fields and devices also require the
--    caller's marker, so a live token cannot recreate orphan rows behind the RPCs.
--    Only service-role provisioning creates a marker (20261209210000), so neither path
--    can be reopened by the deleted user.
-- 4. Rows already orphaned by earlier deletions are purged once.
--
-- Not covered: the gateway caches a positive marker read for 30 s per isolate
-- (gateway/src/auth.ts), so a gateway route can stay open for up to 30 s after the
-- deletion. `sync.invites` keeps its hash-only bookkeeping (created_by/used_by).

create or replace function sync.purge_deleted_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from sync.accounts where user_id = old.id;
  delete from sync.records where user_id = old.id;
  delete from sync.setting_fields where user_id = old.id;
  delete from sync.devices where user_id = old.id;
  return old;
end;
$$;

comment on function sync.purge_deleted_user() is
  'AFTER DELETE trigger on auth.users: removes the user''s sync marker, records, setting fields and devices.';

revoke all on function sync.purge_deleted_user() from public;
revoke all on function sync.purge_deleted_user() from anon, authenticated;

drop trigger if exists sync_purge_deleted_user on auth.users;
create trigger sync_purge_deleted_user
  after delete on auth.users
  for each row execute function sync.purge_deleted_user();

-- One-time purge of rows whose auth user is already gone.
delete from sync.accounts a
where not exists (select 1 from auth.users u where u.id = a.user_id);
delete from sync.records r
where not exists (select 1 from auth.users u where u.id = r.user_id);
delete from sync.setting_fields s
where not exists (select 1 from auth.users u where u.id = s.user_id);
delete from sync.devices d
where not exists (select 1 from auth.users u where u.id = d.user_id);

-- Pull is marker-gated like push. Body otherwise identical to 20261209120000 (FU6),
-- including `server_time`.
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
  if not exists (select 1 from sync.accounts where user_id = v_uid) then
    raise exception 'sync account unavailable' using errcode = '42501';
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
      ),
      'server_time', now()
    )
  );
end;
$$;

comment on function sync.pull(bigint, int) is
  'Returns the caller''s rows with server_seq > p_cursor, ordered by server_seq, plus the server wall clock, as JSON. Refuses a caller without a sync.accounts marker (42501).';

revoke all on function sync.pull(bigint, int) from public;
grant execute on function sync.pull(bigint, int) to authenticated, service_role;

-- Direct writes need the caller's marker too. The subquery runs under the caller's
-- accounts_select_own policy, which returns only the caller's own marker.
drop policy if exists records_insert_own on sync.records;
create policy records_insert_own on sync.records
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );
drop policy if exists records_update_own on sync.records;
create policy records_update_own on sync.records
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );

drop policy if exists setting_fields_insert_own on sync.setting_fields;
create policy setting_fields_insert_own on sync.setting_fields
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );
drop policy if exists setting_fields_update_own on sync.setting_fields;
create policy setting_fields_update_own on sync.setting_fields
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );

drop policy if exists devices_insert_own on sync.devices;
create policy devices_insert_own on sync.devices
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );
drop policy if exists devices_update_own on sync.devices;
create policy devices_update_own on sync.devices
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
  );
