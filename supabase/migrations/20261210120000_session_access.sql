-- Per-session access control (Astra S5): revoke one signed-in session without
-- touching the account. `sync.devices` stays client bookkeeping (label/platform/
-- cursor/last-seen, heartbeat); `sync.session_access` is the protected,
-- server-owned binding of a verified `(user_id, session_id)` to one device, and
-- `sync.session_revocations` is immutable history kept separate from deletable
-- device/sync rows so `delete_my_data`, account disable/re-enable and device
-- cleanup can never resurrect a revoked session.
--
-- `uid` and `sid` are always derived from verified JWT claims
-- (`auth.uid()` + `auth.jwt()->>'session_id'`, with `sid` accepted as the same
-- signed claim used by other issuers). They are never taken from request
-- parameters, and a client-supplied `device_id` is never a session substitute.
--
-- Cutover (proposal §3): this migration ships in the registration phase
-- (`sync.session_cutover.required = false`). Revoked registered sessions are
-- denied in both phases; unregistered/missing-claim sessions are tolerated only
-- until the owner flips the flag with `sync.set_session_access_required(true)`
-- after clients upgrade — then stale clients must upgrade or sign in again.
-- Without a stable verified `session_id` in hosted JWTs the per-session claim
-- must stay blocked and account disable (`sync.accounts` marker removal) is the
-- coarse control; never substitute a client ID.
--
-- Meaning of revoke: blocks this session from MangaVerse services, including a
-- still-valid old JWT and any refreshed JWT carrying the same session id. It
-- does not wipe downloaded content, revoke an email inbox, or delete the
-- Supabase Auth session, and this migration never edits managed `auth.*` rows.

-- Client bookkeeping gains the bounded display fields the devices list shows.
alter table sync.devices add column if not exists label text;
alter table sync.devices add column if not exists platform text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'devices_label_bounded'
  ) then
    alter table sync.devices add constraint devices_label_bounded
      check (label is null or char_length(btrim(label)) between 1 and 80);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'devices_platform_known'
  ) then
    alter table sync.devices add constraint devices_platform_known
      check (
        platform is null
        or platform in ('windows', 'macos', 'linux', 'ios', 'android', 'web', 'unknown')
      );
  end if;
end;
$$;

-- Cutover flag: one row, owner-controlled through a service-role function only.
create table if not exists sync.session_cutover (
  singleton boolean primary key default true,
  required  boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint session_cutover_singleton check (singleton)
);
insert into sync.session_cutover (singleton, required)
values (true, false)
on conflict (singleton) do nothing;

comment on table sync.session_cutover is
  'S5 cutover flag. false = registration phase; true = every session must carry a verified session_id claim and a registration. Owner flips it with sync.set_session_access_required().';

-- Protected session binding, keyed by verified (user_id, session_id).
create table if not exists sync.session_access (
  user_id      uuid not null,
  session_id   text not null,
  device_id    uuid not null,
  label        text,
  platform     text,
  registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz,
  revoked_by   uuid,
  primary key (user_id, session_id),
  constraint session_access_session_format
    check (session_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  constraint session_access_label_bounded
    check (label is null or char_length(btrim(label)) between 1 and 80),
  constraint session_access_platform_known
    check (
      platform is null
      or platform in ('windows', 'macos', 'linux', 'ios', 'android', 'web', 'unknown')
    ),
  constraint session_access_revoked_pair
    check ((revoked_at is null) = (revoked_by is null))
);

comment on table sync.session_access is
  'Server-owned binding of a verified (user_id, session_id) to one device_id. No direct client DML; only the security-definer session RPCs write it.';

create index if not exists session_access_user_device_idx
  on sync.session_access (user_id, device_id);

-- Immutable revocation history. Survives delete_my_data, marker disable/
-- re-enable and device cleanup; purged only by sync.purge_revoked_sessions()
-- after the retention floor (refresh-lineage expiry), or not at all.
create table if not exists sync.session_revocations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null,
  session_id       text not null,
  device_id        uuid not null,
  revoked_at       timestamptz not null default now(),
  revoked_by       uuid not null,
  actor_session_id text,
  constraint session_revocations_session_unique unique (user_id, session_id),
  constraint session_revocations_session_format
    check (session_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  constraint session_revocations_actor_format check (
    actor_session_id is null
    or actor_session_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
  )
);

comment on table sync.session_revocations is
  'Immutable per-session revocation history (server time, actor derived from verified claims). The auth.users purge trigger deliberately keeps these rows.';

create index if not exists session_revocations_user_idx
  on sync.session_revocations (user_id);

alter table sync.session_cutover enable row level security;
alter table sync.session_cutover force row level security;
alter table sync.session_access enable row level security;
alter table sync.session_access force row level security;
alter table sync.session_revocations enable row level security;
alter table sync.session_revocations force row level security;

-- No policies for `authenticated`: with forced RLS that makes every direct
-- client read/write on these tables empty/refused. All client access goes
-- through the restricted RPCs below, which derive uid/sid from claims.
revoke all on table sync.session_cutover from public, anon, authenticated;
revoke all on table sync.session_access from public, anon, authenticated;
revoke all on table sync.session_revocations from public, anon, authenticated;
grant select, insert, update, delete on table
  sync.session_cutover, sync.session_access, sync.session_revocations
to service_role;

-- Revocations are append-only for every role except the retention purge, which
-- arms this trigger with a transaction-local flag.
create or replace function sync.guard_session_revocations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('sync.session_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'session revocations are immutable' using errcode = '42501';
end;
$$;

comment on function sync.guard_session_revocations() is
  'Blocks UPDATE/DELETE on sync.session_revocations unless the retention purge armed sync.session_purge in this transaction.';

revoke all on function sync.guard_session_revocations() from public;
revoke all on function sync.guard_session_revocations() from anon, authenticated;

drop trigger if exists session_revocations_guard on sync.session_revocations;
create trigger session_revocations_guard
  before update or delete on sync.session_revocations
  for each row execute function sync.guard_session_revocations();

-- The verified session claim. `session_id` is the Supabase GoTrue claim name;
-- `sid` is the same signed claim under the name other issuers use. Either way
-- the value comes from the verified JWT, never from a parameter.
create or replace function sync.session_id_claim()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select nullif(coalesce(
    (auth.jwt() ->> 'session_id'),
    (auth.jwt() ->> 'sid')
  ), '')
$$;

comment on function sync.session_id_claim() is
  'The verified session_id (or sid) claim of the caller''s JWT, or null when the token carries none.';

revoke all on function sync.session_id_claim() from public;
grant execute on function sync.session_id_claim() to authenticated, service_role;

-- Session state for one (uid, sid) pair. Security definer so RLS on the
-- protected tables never makes the answer caller-dependent, and so policies on
-- other tables can consult it without self-referential recursion. It takes uid
-- as a parameter for internal/definer use; `authenticated` is NOT granted
-- EXECUTE, so clients can only ever learn their own state via sync.session_state().
create or replace function sync.session_state_for(p_uid uuid, p_sid text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_required boolean;
begin
  if p_uid is null then
    return 'denied';
  end if;
  if not exists (select 1 from sync.accounts where user_id = p_uid) then
    return 'no_account';
  end if;
  if p_sid is null or btrim(p_sid) = '' then
    return 'missing_claim';
  end if;
  if exists (
    select 1 from sync.session_revocations
    where user_id = p_uid and session_id = p_sid
  ) then
    return 'revoked';
  end if;
  if exists (
    select 1 from sync.session_access
    where user_id = p_uid and session_id = p_sid and revoked_at is not null
  ) then
    return 'revoked';
  end if;
  if exists (
    select 1 from sync.session_access
    where user_id = p_uid and session_id = p_sid
  ) then
    return 'active';
  end if;
  select required into v_required from sync.session_cutover where singleton;
  if coalesce(v_required, false) then
    return 'unregistered';
  end if;
  return 'unregistered_compat';
end;
$$;

comment on function sync.session_state_for(uuid, text) is
  'Internal: denied/no_account/missing_claim/revoked/active/unregistered/unregistered_compat for a (uid, sid) pair. No EXECUTE grant to authenticated.';

revoke all on function sync.session_state_for(uuid, text) from public;
revoke all on function sync.session_state_for(uuid, text) from anon, authenticated;
grant execute on function sync.session_state_for(uuid, text) to service_role;

-- Boolean predicate for RLS policies: true only for an active session, or in
-- the registration phase for a missing/unregistered claim (cutover window).
create or replace function sync.session_is_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state text := sync.session_state_for(auth.uid(), sync.session_id_claim());
begin
  return v_state in ('active', 'unregistered_compat', 'missing_claim')
    and not (
      v_state = 'missing_claim'
      and exists (select 1 from sync.session_cutover where singleton and required)
    );
end;
$$;

comment on function sync.session_is_allowed() is
  'RLS predicate: the caller''s verified session is active, or the cutover is still in its registration phase. Revoked and (after cutover) missing/unregistered sessions are refused.';

revoke all on function sync.session_is_allowed() from public;
grant execute on function sync.session_is_allowed() to authenticated, service_role;

-- Device binding predicate for write policies: a registered session may write
-- only rows carrying its bound device_id. Unregistered/missing-claim callers
-- pass only in the registration phase (session_is_allowed decides at cutover).
create or replace function sync.session_device_matches(p_device_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sid text := sync.session_id_claim();
  v_row sync.session_access%rowtype;
begin
  if p_device_id is null or v_sid is null then
    return true;
  end if;
  select * into v_row
  from sync.session_access
  where user_id = auth.uid() and session_id = v_sid;
  if not found then
    return true;
  end if;
  if v_row.revoked_at is not null then
    return false;
  end if;
  return v_row.device_id = p_device_id;
end;
$$;

comment on function sync.session_device_matches(uuid) is
  'True when the caller''s registered session is bound to p_device_id (or no registration binds it yet, registration phase only).';

revoke all on function sync.session_device_matches(uuid) from public;
grant execute on function sync.session_device_matches(uuid) to authenticated, service_role;

-- Raising form for the security-invoker/definer RPCs, so a revoked or (post-
-- cutover) unregistered session gets a typed 403-class refusal, not empty rows.
create or replace function sync.assert_session_allowed()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state text := sync.session_state_for(auth.uid(), sync.session_id_claim());
begin
  if v_state = 'active' or v_state = 'unregistered_compat' then
    return;
  end if;
  if v_state = 'missing_claim'
     and not exists (select 1 from sync.session_cutover where singleton and required) then
    return;
  end if;
  if v_state = 'revoked' then
    raise exception 'session revoked' using errcode = '42501';
  end if;
  if v_state = 'no_account' or v_state = 'denied' then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  raise exception 'session not registered' using errcode = '42501';
end;
$$;

comment on function sync.assert_session_allowed() is
  'Raises 42501 (session revoked / sync account unavailable / session not registered) unless the caller''s verified session may use sync.';

revoke all on function sync.assert_session_allowed() from public;
grant execute on function sync.assert_session_allowed() to authenticated, service_role;

-- The caller's own session status. This is what the refresh broker and the
-- gateway client check after a refresh: a revoked answer must refuse the fresh
-- token, and any transport failure must refuse rather than fail open.
create or replace function sync.session_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sid text := sync.session_id_claim();
  v_required boolean := false;
begin
  select required into v_required from sync.session_cutover where singleton;
  return jsonb_build_object(
    'status', sync.session_state_for(v_uid, v_sid),
    'required', coalesce(v_required, false)
  );
end;
$$;

comment on function sync.session_state() is
  'Returns {status, required} for the caller''s own verified (uid, session_id). Revoked is definitive; callers must fail closed on any other transport error.';

revoke all on function sync.session_state() from public;
grant execute on function sync.session_state() to authenticated, service_role;

-- Register (or heartbeat) the caller's session, bound to one device.
-- uid/sid come from verified claims only; all timestamps are server time.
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
  v_now timestamptz := now();
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_platform text := coalesce(nullif(btrim(coalesce(p_platform, '')), ''), 'unknown');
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
  if v_label is not null and char_length(v_label) > 80 then
    raise exception 'label is too long' using errcode = '22023';
  end if;
  if v_platform not in ('windows', 'macos', 'linux', 'ios', 'android', 'web', 'unknown') then
    raise exception 'invalid platform' using errcode = '22023';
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

  insert into sync.session_access as sa (
    user_id, session_id, device_id, label, platform, registered_at, last_seen_at
  ) values (
    v_uid, v_sid, p_device_id, v_label, v_platform, v_now, v_now
  )
  on conflict (user_id, session_id) do update
    set last_seen_at = excluded.last_seen_at,
        label = coalesce(excluded.label, sa.label),
        platform = excluded.platform;

  -- `sync.devices` remains the client-visible bookkeeping row (cursor kept).
  insert into sync.devices as dev (user_id, device_id, last_seen, label, platform)
  values (v_uid, p_device_id, v_now, v_label, v_platform)
  on conflict (user_id, device_id) do update
    set last_seen = excluded.last_seen,
        label = coalesce(excluded.label, dev.label),
        platform = excluded.platform;

  return jsonb_build_object(
    'status', 'active',
    'session_ref', v_sid,
    'device_id', p_device_id,
    'server_time', v_now
  );
end;
$$;

comment on function sync.register_session(uuid, text, text) is
  'Registers/heartbeats the caller''s verified session bound to p_device_id. Checks the account marker and the revocation deny-list even at registration; a session binds to one device for life.';

revoke all on function sync.register_session(uuid, text, text) from public;
grant execute on function sync.register_session(uuid, text, text) to authenticated, service_role;

-- List the caller's own sessions (RLS-equivalent scoping inside the definer):
-- other accounts' rows are never returned. The caller must hold a verified
-- claim and an account marker and must not itself be revoked.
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
      select jsonb_agg(to_jsonb(s) order by s.last_seen_at desc)
      from (
        select
          session_id as session_ref,
          device_id,
          label,
          platform,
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
  'Lists only the caller''s sessions with bounded label/platform/last_seen/status and the opaque session_ref. A revoked caller is refused.';

revoke all on function sync.list_sessions() from public;
grant execute on function sync.list_sessions() to authenticated, service_role;

-- Revoke one of the caller's own sessions by its opaque reference. Writes the
-- immutable history row and stamps the access row with server time; the actor
-- uid/session are derived from verified claims, never from parameters.
create or replace function sync.revoke_session(p_session_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_sid text := sync.session_id_claim();
  v_now timestamptz := now();
  v_target sync.session_access%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if v_actor_sid is null then
    raise exception 'session claim unavailable' using errcode = '42501';
  end if;
  if not exists (select 1 from sync.accounts where user_id = v_uid) then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  if sync.session_state_for(v_uid, v_actor_sid) = 'revoked' then
    raise exception 'session revoked' using errcode = '42501';
  end if;
  if p_session_id is null or p_session_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' then
    raise exception 'invalid session reference' using errcode = '22023';
  end if;

  select * into v_target
  from sync.session_access
  where user_id = v_uid and session_id = p_session_id
  for update;
  if not found then
    raise exception 'session not found' using errcode = '22023';
  end if;

  if v_target.revoked_at is not null then
    return jsonb_build_object(
      'session_ref', p_session_id,
      'status', 'revoked',
      'revoked_at', v_target.revoked_at,
      'already_revoked', true
    );
  end if;

  insert into sync.session_revocations (
    user_id, session_id, device_id, revoked_at, revoked_by, actor_session_id
  ) values (
    v_uid, p_session_id, v_target.device_id, v_now, v_uid, v_actor_sid
  )
  on conflict (user_id, session_id) do nothing;

  update sync.session_access
  set revoked_at = v_now, revoked_by = v_uid
  where user_id = v_uid and session_id = p_session_id;

  return jsonb_build_object(
    'session_ref', p_session_id,
    'status', 'revoked',
    'revoked_at', v_now,
    'already_revoked', false
  );
end;
$$;

comment on function sync.revoke_session(text) is
  'Revokes one of the caller''s sessions by opaque reference. Idempotent; writes immutable history with server time. Never touches auth.* or sync.devices.';

revoke all on function sync.revoke_session(text) from public;
grant execute on function sync.revoke_session(text) to authenticated, service_role;

-- Owner cutover switch. Service role only; flipping to required makes every
-- privileged surface refuse missing/unregistered claims (stale clients must
-- upgrade or sign in again, which issues a fresh registered session).
create or replace function sync.set_session_access_required(p_required boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_required is null then
    raise exception 'required is required' using errcode = '22023';
  end if;
  update sync.session_cutover
  set required = p_required, updated_at = now()
  where singleton;
  return jsonb_build_object('required', p_required, 'server_time', now());
end;
$$;

comment on function sync.set_session_access_required(boolean) is
  'Owner-only S5 cutover switch. Service role only.';

revoke all on function sync.set_session_access_required(boolean) from public;
grant execute on function sync.set_session_access_required(boolean) to service_role;

-- Retention purge: the ONLY way revocation history dies, and only for rows at
-- least 30 days old (refresh-lineage expiry). Full offboarding (auth user
-- deletion) removes session_access rows via the purge trigger but keeps this
-- history; use this after the retention for housekeeping.
create or replace function sync.purge_revoked_sessions(p_before timestamptz)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  if p_before is null or p_before > now() - interval '30 days' then
    raise exception 'revoked-session purge requires a cutoff at least 30 days in the past'
      using errcode = '22023';
  end if;
  perform set_config('sync.session_purge', 'on', true);
  delete from sync.session_revocations where revoked_at < p_before;
  get diagnostics v_deleted = row_count;
  delete from sync.session_access
  where revoked_at is not null and revoked_at < p_before
    and not exists (
      select 1 from sync.session_revocations r
      where r.user_id = session_access.user_id
        and r.session_id = session_access.session_id
    );
  perform set_config('sync.session_purge', 'off', true);
  return v_deleted;
end;
$$;

comment on function sync.purge_revoked_sessions(timestamptz) is
  'Maintenance: purges revocation history older than the 30-day floor. Service role only.';

revoke all on function sync.purge_revoked_sessions(timestamptz) from public;
grant execute on function sync.purge_revoked_sessions(timestamptz) to service_role;

-- Full offboarding (auth user deleted) also drops the session bindings; the
-- revocation history deliberately survives (see 20261209220000 header).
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
  delete from sync.session_access where user_id = old.id;
  return old;
end;
$$;

comment on function sync.purge_deleted_user() is
  'AFTER DELETE trigger on auth.users: removes marker, records, setting fields, devices and session bindings. Revocation history is kept.';

revoke all on function sync.purge_deleted_user() from public;
revoke all on function sync.purge_deleted_user() from anon, authenticated;

-- Direct PostgREST access is session-gated on every sync table: a revoked
-- session (or, after cutover, a missing/unregistered claim) sees no rows and
-- cannot write. Reads filter instead of raising, so RPCs raise explicitly.
drop policy if exists accounts_select_own on sync.accounts;
create policy accounts_select_own on sync.accounts
  for select to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());
drop policy if exists accounts_update_own on sync.accounts;
create policy accounts_update_own on sync.accounts
  for update to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed())
  with check (user_id = auth.uid() and sync.session_is_allowed());
drop policy if exists accounts_delete_own on sync.accounts;
create policy accounts_delete_own on sync.accounts
  for delete to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());

drop policy if exists devices_select_own on sync.devices;
create policy devices_select_own on sync.devices
  for select to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());
drop policy if exists devices_insert_own on sync.devices;
create policy devices_insert_own on sync.devices
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
  );
drop policy if exists devices_update_own on sync.devices;
create policy devices_update_own on sync.devices
  for update to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
    and sync.session_device_matches(device_id)
  );
drop policy if exists devices_delete_own on sync.devices;
create policy devices_delete_own on sync.devices
  for delete to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());

drop policy if exists records_select_own on sync.records;
create policy records_select_own on sync.records
  for select to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());
drop policy if exists records_insert_own on sync.records;
create policy records_insert_own on sync.records
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
    and sync.session_device_matches(device_id)
  );
drop policy if exists records_update_own on sync.records;
create policy records_update_own on sync.records
  for update to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
    and sync.session_device_matches(device_id)
  );
drop policy if exists records_delete_own on sync.records;
create policy records_delete_own on sync.records
  for delete to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());

drop policy if exists setting_fields_select_own on sync.setting_fields;
create policy setting_fields_select_own on sync.setting_fields
  for select to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());
drop policy if exists setting_fields_insert_own on sync.setting_fields;
create policy setting_fields_insert_own on sync.setting_fields
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
    and sync.session_device_matches(device_id)
  );
drop policy if exists setting_fields_update_own on sync.setting_fields;
create policy setting_fields_update_own on sync.setting_fields
  for update to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed())
  with check (
    user_id = auth.uid()
    and exists (select 1 from sync.accounts a where a.user_id = auth.uid())
    and sync.session_is_allowed()
    and sync.session_device_matches(device_id)
  );
drop policy if exists setting_fields_delete_own on sync.setting_fields;
create policy setting_fields_delete_own on sync.setting_fields
  for delete to authenticated
  using (user_id = auth.uid() and sync.session_is_allowed());

-- Pull: explicit session assertion (a security-invoker select would otherwise
-- just filter to empty rows for a revoked session). Body otherwise identical
-- to 20261209220000.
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
  -- Assert before any invoker-RLS read so a revoked session gets its typed
  -- refusal instead of a marker filtered away by the gated select policy.
  perform sync.assert_session_allowed();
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
  'Returns the caller''s rows with server_seq > p_cursor, ordered by server_seq, plus the server wall clock, as JSON. Refuses a caller without a sync.accounts marker or with a revoked/unregistered session (42501).';

revoke all on function sync.pull(bigint, int) from public;
grant execute on function sync.pull(bigint, int) to authenticated, service_role;

-- Push: identical merge to 20261209210000 plus the session assertion before
-- the account lock. Device binding for the rows it writes is also enforced by
-- the records/setting_fields write policies above.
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

  perform sync.assert_session_allowed();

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
  'Merges a batch by (hlc, device_id) at the caller''s generation. SG001 rejects a generation mismatch; SG002 rejects a batch over 8 MiB; both reject the entire batch before any write. 42501 refuses a revoked (or, after cutover, unregistered) session before the account lock; row device binding is also enforced by the write policies.';

revoke all on function sync.push(jsonb, bigint) from public;
grant execute on function sync.push(jsonb, bigint) to authenticated, service_role;


-- Delete-my-data: session-gated like every privileged surface. It still never
-- touches session_access/session_revocations, so it cannot resurrect a
-- revoked session (the revoking session itself is refused before any delete).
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
  perform sync.assert_session_allowed();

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
  'Atomically bumps the caller''s account generation and deletes their records, setting fields and devices. Session-gated; revocation history is never touched, so it cannot resurrect a revoked session. The only generation writer.';

revoke all on function sync.delete_my_data() from public;
grant execute on function sync.delete_my_data() to authenticated, service_role;

-- Redeem: a revoked session must not (re)create a marker. The caller may not
-- have one yet, so only the revocation deny-list is consulted here.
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
  if exists (
    select 1 from sync.session_revocations
    where user_id = v_uid and session_id = sync.session_id_claim()
  ) then
    raise exception 'session revoked' using errcode = '42501';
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
  'Validates an invite hash, expiry and one-use, refuses a revoked session, marks it used, and creates the caller''s sync.accounts row.';

revoke all on function sync.redeem_invite(text) from public;
grant execute on function sync.redeem_invite(text) to authenticated, service_role;
