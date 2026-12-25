-- Less data about devices (#764, plan section 9.6): the server stops storing device names
-- and platforms and keeps "last seen" to the day. Names come back inside an encrypted row
-- once the app sends them that way.
--
-- sync.register_session keeps its parameters, so apps already installed keep working, but it
-- ignores the name and platform.

alter table sync.devices
  drop column label,
  drop column platform,
  alter column last_seen drop default,
  alter column last_seen type date using (last_seen at time zone 'utc')::date,
  alter column last_seen set default (now() at time zone 'utc')::date;

alter table sync.session_access
  drop column label,
  drop column platform,
  alter column last_seen_at drop default,
  alter column last_seen_at type date using (last_seen_at at time zone 'utc')::date,
  alter column last_seen_at set default (now() at time zone 'utc')::date;

create or replace function sync.register_session(
  p_device_id uuid,
  p_label text default null,
  p_platform text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := sync.session_id_claim();
  v_today date := (now() at time zone 'utc')::date;
  v_existing sync.session_access%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_sid is null then
    raise exception 'session claim unavailable' using errcode = '42501';
  end if;
  if not exists (select 1 from sync.accounts where user_id = v_uid) then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  if p_device_id is null then
    raise exception 'device_id is required' using errcode = '22023';
  end if;

  -- Revocation history wins over everything, including re-registration under a
  -- changed device_id and rows deleted by any cleanup path.
  if exists (
    select 1 from sync.session_revocations
    where user_id = v_uid and session_id = v_sid
  ) then
    raise exception 'session revoked' using errcode = '42501';
  end if;

  select * into v_existing
  from sync.session_access
  where user_id = v_uid and session_id = v_sid
  for update;

  if found then
    if v_existing.revoked_at is not null then
      raise exception 'session revoked' using errcode = '42501';
    end if;
    if v_existing.device_id <> p_device_id then
      raise exception 'session device mismatch' using errcode = '42501';
    end if;
  end if;

  insert into sync.session_access (user_id, session_id, device_id, last_seen_at)
  values (v_uid, v_sid, p_device_id, v_today)
  on conflict (user_id, session_id) do update set last_seen_at = excluded.last_seen_at;

  -- `sync.devices` remains the client-visible bookkeeping row (cursor kept).
  insert into sync.devices (user_id, device_id, last_seen)
  values (v_uid, p_device_id, v_today)
  on conflict (user_id, device_id) do update set last_seen = excluded.last_seen;

  return jsonb_build_object(
    'status', 'active',
    'session_ref', v_sid,
    'device_id', p_device_id,
    'server_time', now()
  );
end;
$$;

comment on function sync.register_session(uuid, text, text) is
  'Registers/heartbeats the caller''s verified session bound to p_device_id. Checks the account marker and the revocation deny-list even at registration; a session binds to one device for life. p_label and p_platform are ignored.';

create or replace function sync.list_sessions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := sync.session_id_claim();
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_sid is null then
    raise exception 'session claim unavailable' using errcode = '42501';
  end if;
  if not exists (select 1 from sync.accounts where user_id = v_uid) then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  if sync.session_state_for(v_uid, v_sid) = 'revoked' then
    raise exception 'session revoked' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'sessions', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.last_seen_at desc, s.registered_at desc)
      from (
        select
          session_id as session_ref,
          device_id,
          registered_at,
          last_seen_at,
          case when revoked_at is null then 'active' else 'revoked' end as status,
          revoked_at,
          (session_id = v_sid) as current
        from sync.session_access
        where user_id = v_uid
      ) s
    ), '[]'::jsonb)
  );
end;
$$;

comment on function sync.list_sessions() is
  'Lists only the caller''s sessions: opaque session_ref, device, status and the day it was last seen. A revoked caller is refused.';
