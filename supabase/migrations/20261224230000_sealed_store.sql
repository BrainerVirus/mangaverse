-- Encrypted server store (#764, slice E2; supabase/README.md "Encrypted store").
--
-- Every row a device sends is sealed with a key the server never has. The server sees a
-- keyed tag, a clock, a device id, a deleted flag and a padded body, and merges by
-- (hlc, device_id) as before. There is no collection, record key, field or jsonb column,
-- so readable data has nowhere to go. The format is in packages/db/src/sync/sealed/.
--
-- Signing in and holding the key are separate. Someone who only gets into the mailbox can
-- sign in, so everything that changes or deletes encrypted data asks for the write proof,
-- which is derived from the key. The one exception is sync.start_over(), for a person who
-- lost every key: it sets the old copy aside for 7 days and any holder of the old key can
-- bring it back.
--
-- SQLSTATEs besides 42501 and 22023:
--   SG001 generation mismatch, SG002 batch over 8 MiB (both as in sync.push)
--   SG004 the account key is not the one the caller expects; read sync.key_state() again
--   SG005 write proof refused
--   SG006 the account moved to the encrypted store; this app needs an update
--   SG007 readable rows newer than p_last_seq exist (detail = newest revision)
--   SG008 too many encrypted copies or key slots
--
-- Lock order everywhere: the sync.accounts row first, then the rest, like sync.push.

-- Key state is not kept in sync.accounts: disabling an account deletes that row and
-- enabling it adds a new one, which would lose the key for good.
create table sync.sealed_accounts (
  user_id     uuid primary key,
  key_no      integer,
  last_key_no integer not null,
  write_hash  bytea,
  sealed_at   timestamptz,
  constraint sealed_accounts_key_pair check ((key_no is null) = (write_hash is null)),
  constraint sealed_accounts_key_range check (last_key_no >= 1 and key_no between 1 and last_key_no),
  constraint sealed_accounts_write_hash_size check (octet_length(write_hash) = 32)
);

comment on table sync.sealed_accounts is
  'The current key number and the hash of its write proof. Survives disable/enable. No direct access; use sync.key_state().';
comment on column sync.sealed_accounts.last_key_no is
  'Highest number ever used. A number is never reused, because rows and slots are bound to it.';
comment on column sync.sealed_accounts.sealed_at is
  'Set by sync.finish_sealing(), to the day. From then on the readable tables refuse this account.';

-- Copies set aside by start_over and cancel_start_over. Their rows and slots stay in place
-- under their own key number until delete_after.
create table sync.retired_keys (
  user_id      uuid not null,
  key_no       integer not null,
  write_hash   bytea not null,
  delete_after timestamptz not null,
  primary key (user_id, key_no),
  constraint retired_keys_write_hash_size check (octet_length(write_hash) = 32)
);

comment on table sync.retired_keys is
  'Keys whose encrypted copy waits 7 days to be deleted. The write proof of one brings it back. No direct access.';

create table sync.key_slots (
  user_id       uuid not null,
  slot_id       uuid not null,
  kind          text not null,
  key_no        integer not null,
  wrapped       bytea not null,
  credential_id bytea,
  expires_at    timestamptz,
  primary key (user_id, slot_id),
  constraint key_slots_kind check (kind in ('recovery', 'transfer', 'passkey')),
  -- Version byte, 12-byte nonce, 32-byte key, 16-byte tag.
  constraint key_slots_wrapped_format check (octet_length(wrapped) = 61 and get_byte(wrapped, 0) = 1),
  constraint key_slots_passkey_id check (
    (kind = 'passkey') = (credential_id is not null)
    and octet_length(credential_id) between 1 and 1023
  ),
  constraint key_slots_transfer_expiry check ((kind = 'transfer') = (expires_at is not null))
);

comment on table sync.key_slots is
  'The account key, wrapped once per way of opening it. The server cannot open any of them. Written only by the key functions.';

create unique index key_slots_one_recovery_idx on sync.key_slots (user_id, key_no)
  where kind = 'recovery';

create table sync.sealed_records (
  user_id    uuid not null,
  tag        bytea not null,
  hlc        text not null,
  device_id  uuid not null,
  deleted    boolean not null,
  deleted_on date,
  key_no     integer not null,
  body       bytea not null,
  server_seq bigint not null,
  -- With the key number, so a row of one key can never block or replace a row of another.
  primary key (user_id, key_no, tag),
  constraint sealed_records_user_seq_key unique (user_id, server_seq),
  constraint sealed_records_tag_size check (octet_length(tag) = 32),
  constraint sealed_records_hlc_format check (hlc ~ '^[0-9]{16}-[0-9]{6}$'),
  constraint sealed_records_deleted_pair check (deleted = (deleted_on is not null)),
  -- 256 B doubling to 1 MiB, the sizes sealRow pads to. Any other length would leak one.
  constraint sealed_records_body_format check (
    octet_length(body) between 256 and 1048576
    and (octet_length(body) & (octet_length(body) - 1)) = 0
    and get_byte(body, 0) = 1
  )
);

-- Ciphertext does not compress.
alter table sync.sealed_records alter column body set storage external;
create index sealed_records_deleted_idx on sync.sealed_records (deleted_on) where deleted;

comment on table sync.sealed_records is
  'One encrypted row per synced record or setting field. Written only by sync.push_sealed(). Deletion marks are kept 180 days.';
comment on column sync.sealed_records.tag is
  'HMAC of collection, record key and field under a key only the person''s devices hold.';

alter table sync.sealed_accounts enable row level security;
alter table sync.sealed_accounts force row level security;
alter table sync.retired_keys enable row level security;
alter table sync.retired_keys force row level security;
alter table sync.key_slots enable row level security;
alter table sync.key_slots force row level security;
alter table sync.sealed_records enable row level security;
alter table sync.sealed_records force row level security;

revoke all on table sync.sealed_accounts, sync.retired_keys, sync.key_slots, sync.sealed_records
  from public, anon, authenticated, service_role;

-- Only the owner removes an account row. A mailbox alone could otherwise start over, delete
-- the row, and so keep the key holder from cancelling until the old copy is gone.
drop policy accounts_delete_own on sync.accounts;
revoke delete on table sync.accounts from authenticated;

-- Reading your own rows is all a client may do directly; the subselects run once per query.
grant select on table sync.key_slots, sync.sealed_records to authenticated;
-- For sync.usage, which runs with the caller's privileges.
grant select on table sync.sealed_records to service_role;

create policy key_slots_select_own on sync.key_slots
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and (select sync.session_is_allowed())
    and (expires_at is null or expires_at > now())
  );
create policy sealed_records_select_own on sync.sealed_records
  for select to authenticated
  using (user_id = (select auth.uid()) and (select sync.session_is_allowed()));

create or replace view sync.usage with (security_invoker = true) as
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
group by user_id
union all
select
  user_id,
  'sealed_records'::text as table_name,
  count(*)::bigint as row_count,
  coalesce(sum(octet_length(body)), 0)::bigint as payload_bytes
from sync.sealed_records
group by user_id;

-- Internal helpers. No role may call them; the functions below run as their owner.

-- Standard base64, or null when the text is anything else.
create function sync.from_base64(p_text text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case
    when p_text ~ '^[A-Za-z0-9+/]+={0,2}$' and length(p_text) % 4 = 0
      then decode(p_text, 'base64')
  end
$$;

-- Checks the caller and holds their account row until commit, so key changes, pushes and
-- deletions of one account happen one at a time.
create function sync.lock_my_account()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_generation bigint;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform sync.assert_session_allowed();
  select generation into v_generation
  from sync.accounts where user_id = auth.uid()
  for no key update;
  if not found then
    raise exception 'sync account unavailable' using errcode = '42501';
  end if;
  return v_generation;
end;
$$;

create function sync.hash_write_proof(p_write_proof text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select extensions.digest(sync.from_base64(p_write_proof), 'sha256')
$$;

-- The current key number, once the proof matches it. Call after sync.lock_my_account().
create function sync.assert_write_proof(p_write_proof text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_account sync.sealed_accounts%rowtype;
begin
  select * into v_account from sync.sealed_accounts where user_id = auth.uid();
  if v_account.key_no is null then
    raise exception 'the account has no key' using errcode = 'SG004';
  end if;
  if v_account.write_hash is distinct from sync.hash_write_proof(p_write_proof) then
    raise exception 'write proof refused' using errcode = 'SG005';
  end if;
  return v_account.key_no;
end;
$$;

-- Makes p_key_no the current key, together with its recovery slot. The number must be the
-- next one: the client already sealed the slot under it, and two devices that race get one
-- key and one refusal.
create function sync.install_key(
  p_key_no integer,
  p_write_hash text,
  p_recovery_slot_id uuid,
  p_recovery_wrapped text
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash bytea := sync.from_base64(p_write_hash);
  v_wrapped bytea := sync.from_base64(p_recovery_wrapped);
  v_last integer;
begin
  if p_recovery_slot_id is null
     or octet_length(v_hash) is distinct from 32
     or octet_length(v_wrapped) is distinct from 61
     or get_byte(v_wrapped, 0) <> 1 then
    raise exception 'invalid key' using errcode = '22023';
  end if;
  select last_key_no into v_last from sync.sealed_accounts where user_id = v_uid;
  if p_key_no is distinct from coalesce(v_last, 0) + 1 then
    raise exception 'not the next key number' using errcode = 'SG004';
  end if;

  insert into sync.sealed_accounts as a (user_id, key_no, last_key_no, write_hash)
  values (v_uid, p_key_no, p_key_no, v_hash)
  on conflict (user_id) do update
    set key_no = excluded.key_no,
        last_key_no = excluded.last_key_no,
        write_hash = excluded.write_hash;
  insert into sync.key_slots (user_id, slot_id, kind, key_no, wrapped)
  values (v_uid, p_recovery_slot_id, 'recovery', p_key_no, v_wrapped);
end;
$$;

-- Sets the current key and its copy aside for 7 days.
create function sync.retire_current_key()
returns void
language sql
set search_path = ''
as $$
  insert into sync.retired_keys (user_id, key_no, write_hash, delete_after)
  select user_id, key_no, write_hash, now() + interval '7 days'
  from sync.sealed_accounts
  where user_id = auth.uid() and key_no is not null
$$;

create function sync.delete_sealed_copy(p_user_id uuid, p_key_no integer)
returns void
language sql
set search_path = ''
as $$
  delete from sync.sealed_records where user_id = p_user_id and key_no = p_key_no;
  delete from sync.key_slots where user_id = p_user_id and key_no = p_key_no;
$$;

revoke all on function
  sync.from_base64(text),
  sync.lock_my_account(),
  sync.hash_write_proof(text),
  sync.assert_write_proof(text),
  sync.install_key(integer, text, uuid, text),
  sync.retire_current_key(),
  sync.delete_sealed_copy(uuid, integer)
from public, anon, authenticated, service_role;

-- What a signed-in device needs to decide its next step: make a key, open one, or offer to
-- cancel somebody starting over. Slots of copies that are still waiting are included, so a
-- recovery code found within the 7 days still opens its copy.
create function sync.key_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_account sync.sealed_accounts%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform sync.assert_session_allowed();
  select * into v_account from sync.sealed_accounts where user_id = v_uid;

  return jsonb_build_object(
    'key_no', v_account.key_no,
    'last_key_no', coalesce(v_account.last_key_no, 0),
    'sealed', v_account.sealed_at is not null,
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slot_id', s.slot_id,
        'kind', s.kind,
        'key_no', s.key_no,
        'wrapped', translate(encode(s.wrapped, 'base64'), E'\n', ''),
        'credential_id', translate(encode(s.credential_id, 'base64'), E'\n', '')
      ) order by s.key_no desc, s.kind, s.slot_id)
      from sync.key_slots s
      where s.user_id = v_uid
        and (s.expires_at is null or s.expires_at > now())
        and (
          s.key_no = v_account.key_no
          or exists (
            select 1 from sync.retired_keys r
            where r.user_id = v_uid and r.key_no = s.key_no and r.delete_after > now()
          )
        )
    ), '[]'::jsonb),
    'waiting', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key_no', r.key_no, 'delete_after', r.delete_after
      ) order by r.key_no desc)
      from sync.retired_keys r
      where r.user_id = v_uid and r.delete_after > now()
    ), '[]'::jsonb)
  );
end;
$$;

comment on function sync.key_state() is
  'The caller''s current key number, whether the account is sealed, its key slots, and copies waiting to be deleted. Never returns a write hash.';

create function sync.create_key(
  p_key_no integer,
  p_write_hash text,
  p_recovery_slot_id uuid,
  p_recovery_wrapped text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform sync.lock_my_account();
  if exists (
    select 1 from sync.sealed_accounts where user_id = auth.uid() and key_no is not null
  ) then
    raise exception 'the account already has a key' using errcode = 'SG004';
  end if;
  perform sync.install_key(p_key_no, p_write_hash, p_recovery_slot_id, p_recovery_wrapped);
  return jsonb_build_object('key_no', p_key_no);
end;
$$;

comment on function sync.create_key(integer, text, uuid, text) is
  'Creates the account key state and its recovery slot in one step, only when there is no current key (SG004 otherwise).';

-- "Empezar de cero". Needs no proof, because the person no longer has one. It never deletes:
-- otherwise a mailbox alone would be enough to destroy the data.
create function sync.start_over(
  p_key_no integer,
  p_write_hash text,
  p_recovery_slot_id uuid,
  p_recovery_wrapped text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform sync.lock_my_account();
  if not exists (
    select 1 from sync.sealed_accounts where user_id = auth.uid() and key_no is not null
  ) then
    raise exception 'the account has no key' using errcode = 'SG004';
  end if;
  if (
    select count(*) from sync.retired_keys
    where user_id = auth.uid() and delete_after > now()
  ) >= 5 then
    raise exception 'too many copies are waiting to be deleted' using errcode = 'SG008';
  end if;
  perform sync.retire_current_key();
  perform sync.install_key(p_key_no, p_write_hash, p_recovery_slot_id, p_recovery_wrapped);
  return jsonb_build_object('key_no', p_key_no);
end;
$$;

comment on function sync.start_over(integer, text, uuid, text) is
  'Starts an empty account under a new key without the old one. The old copy waits 7 days; sync.cancel_start_over() brings it back.';

-- The copy that was current is set aside in turn, not deleted: a lost device still knows an
-- old key and must not be able to destroy the new copy with it.
create function sync.cancel_start_over(p_write_proof text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_retired sync.retired_keys%rowtype;
begin
  perform sync.lock_my_account();
  delete from sync.retired_keys
  where user_id = v_uid
    and delete_after > now()
    and write_hash = sync.hash_write_proof(p_write_proof)
  returning * into v_retired;
  if not found then
    raise exception 'write proof refused' using errcode = 'SG005';
  end if;
  perform sync.retire_current_key();
  update sync.sealed_accounts
  set key_no = v_retired.key_no, write_hash = v_retired.write_hash
  where user_id = v_uid;
  return jsonb_build_object('key_no', v_retired.key_no);
end;
$$;

comment on function sync.cancel_start_over(text) is
  'Makes a waiting copy current again, given its write proof. The copy it replaces waits 7 days in turn.';

-- "Cambiar la llave", after losing a device that holds the key. The old copy goes at once,
-- so that device cannot bring it back; the caller must hold everything it wants to keep.
create function sync.change_key(
  p_write_proof text,
  p_key_no integer,
  p_write_hash text,
  p_recovery_slot_id uuid,
  p_recovery_wrapped text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old integer;
begin
  perform sync.lock_my_account();
  v_old := sync.assert_write_proof(p_write_proof);
  perform sync.delete_sealed_copy(auth.uid(), v_old);
  perform sync.install_key(p_key_no, p_write_hash, p_recovery_slot_id, p_recovery_wrapped);
  return jsonb_build_object('key_no', p_key_no);
end;
$$;

comment on function sync.change_key(text, integer, text, uuid, text) is
  'Replaces the key and deletes the copy under the old one. Download everything first and upload it again after. Other waiting copies are not touched.';

create function sync.put_key_slot(
  p_write_proof text,
  p_slot_id uuid,
  p_kind text,
  p_wrapped text,
  p_credential_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_key_no integer;
  v_wrapped bytea := sync.from_base64(p_wrapped);
  v_credential bytea := sync.from_base64(p_credential_id);
  v_expires_at timestamptz;
begin
  perform sync.lock_my_account();
  v_key_no := sync.assert_write_proof(p_write_proof);
  if p_slot_id is null
     or p_kind is null
     or p_kind not in ('recovery', 'transfer', 'passkey')
     or octet_length(v_wrapped) is distinct from 61
     or get_byte(v_wrapped, 0) <> 1
     or (p_kind = 'passkey') <> (p_credential_id is not null)
     or (p_kind = 'passkey' and coalesce(octet_length(v_credential), 0) not between 1 and 1023) then
    raise exception 'invalid key slot' using errcode = '22023';
  end if;

  -- A new recovery code replaces the old one; used-up transfer slots go.
  delete from sync.key_slots
  where user_id = v_uid
    and ((p_kind = 'recovery' and kind = 'recovery' and key_no = v_key_no) or expires_at <= now());
  if (select count(*) from sync.key_slots where user_id = v_uid and key_no = v_key_no) >= 20 then
    raise exception 'too many key slots' using errcode = 'SG008';
  end if;
  if p_kind = 'transfer' then
    v_expires_at := now() + interval '5 minutes';
  end if;
  insert into sync.key_slots (user_id, slot_id, kind, key_no, wrapped, credential_id, expires_at)
  values (v_uid, p_slot_id, p_kind, v_key_no, v_wrapped, v_credential, v_expires_at);
  return jsonb_build_object('slot_id', p_slot_id, 'expires_at', v_expires_at);
end;
$$;

comment on function sync.put_key_slot(text, uuid, text, text, text) is
  'Adds a way to open the current key. A recovery slot replaces the old one; a transfer slot lasts 5 minutes.';

create function sync.delete_key_slot(p_write_proof text, p_slot_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key_no integer;
begin
  perform sync.lock_my_account();
  v_key_no := sync.assert_write_proof(p_write_proof);
  if exists (
    select 1 from sync.key_slots
    where user_id = auth.uid() and slot_id = p_slot_id and kind = 'recovery'
  ) then
    raise exception 'a recovery slot can only be replaced' using errcode = '22023';
  end if;
  delete from sync.key_slots
  where user_id = auth.uid() and slot_id = p_slot_id and key_no = v_key_no;
  return jsonb_build_object('deleted', found);
end;
$$;

comment on function sync.delete_key_slot(text, uuid) is
  'Removes a passkey or a used transfer slot of the current key. The recovery slot can only be replaced.';

-- Merges sealed rows by (hlc, device_id). Differences from sync.push, all because the row is
-- authenticated as a whole and the server cannot change any part of it:
--   - a clock over 5 minutes ahead is refused (clock_ahead), not rewritten;
--   - the device id must be lowercase, as it comes back that way;
--   - a session may send rows of another device: moving old data and changing the key keep
--     each row's own device id. The write proof takes the place of that check.
create function sync.push_sealed(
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
      v_accepted := v_accepted
        || jsonb_build_object('tag', v_tag_text, 'server_seq', v_server_seq);
    end if;
  end loop;

  return jsonb_build_object(
    'accepted', v_accepted, 'rejected', v_rejected, 'server_time', now()
  );
end;
$$;

comment on function sync.push_sealed(jsonb, bigint, integer, text) is
  'Merges sealed rows by (hlc, device_id). The whole batch is refused on a wrong generation (SG001), size (SG002), key number (SG004) or write proof (SG005); single rows are refused as stale, clock_ahead or invalid_*.';

-- A page ends at p_limit rows or about 8 MiB of base64, whichever is first, but always holds
-- at least one row.
create function sync.pull_sealed(
  p_key_no integer,
  p_cursor bigint default 0,
  p_limit integer default 500
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 500), 1000));
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform sync.assert_session_allowed();
  if p_cursor is null or p_cursor < 0 then
    raise exception 'cursor must be >= 0' using errcode = '22023';
  end if;
  if not exists (
    select 1 from sync.sealed_accounts where user_id = v_uid and key_no = p_key_no
  ) then
    raise exception 'not the current key number' using errcode = 'SG004';
  end if;

  return (
    with candidates as (
      select s.*
      from sync.sealed_records s
      where s.user_id = v_uid and s.key_no = p_key_no and s.server_seq > p_cursor
      order by s.server_seq
      limit v_limit + 1
    ),
    sized as (
      select
        c.*,
        row_number() over (order by c.server_seq) as position,
        sum(octet_length(c.body)) over (order by c.server_seq) as bytes
      from candidates c
    ),
    page as (
      select * from sized
      where position <= v_limit and (position = 1 or bytes <= 6291456)
    )
    select jsonb_build_object(
      'cursor', coalesce((select max(server_seq) from page), p_cursor),
      'has_more', (select count(*) from candidates) > (select count(*) from page),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'tag', translate(encode(tag, 'base64'), E'\n', ''),
          'hlc', hlc,
          'device_id', device_id,
          'deleted', deleted,
          'key_no', key_no,
          'body', translate(encode(body, 'base64'), E'\n', ''),
          'server_seq', server_seq
        ) order by server_seq)
        from page
      ), '[]'::jsonb),
      'server_time', now()
    )
  );
end;
$$;

comment on function sync.pull_sealed(integer, bigint, integer) is
  'The caller''s sealed rows of the current key with server_seq > p_cursor, oldest first. SG004 when p_key_no is not the current key.';

-- The last step of moving an account: the device has copied and compared everything up to
-- p_last_seq, so the readable rows go in the same step that locks the readable tables.
create function sync.finish_sealing(p_write_proof text, p_last_seq bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_newest bigint;
begin
  perform sync.lock_my_account();
  perform sync.assert_write_proof(p_write_proof);
  if p_last_seq is null then
    raise exception 'p_last_seq is required' using errcode = '22023';
  end if;
  select greatest(
    (select max(server_seq) from sync.records where user_id = v_uid),
    (select max(server_seq) from sync.setting_fields where user_id = v_uid)
  ) into v_newest;
  if v_newest > p_last_seq then
    raise exception 'readable rows changed since they were copied'
      using errcode = 'SG007', detail = v_newest::text;
  end if;
  delete from sync.records where user_id = v_uid;
  delete from sync.setting_fields where user_id = v_uid;
  update sync.sealed_accounts
  set sealed_at = coalesce(sealed_at, date_trunc('day', now()))
  where user_id = v_uid;
  return jsonb_build_object('sealed', true);
end;
$$;

comment on function sync.finish_sealing(text, bigint) is
  'Deletes the caller''s readable rows and closes the readable tables for the account. SG007 when an old app wrote after p_last_seq; copy again from there. Safe to repeat.';

-- The readable tables refuse a sealed account. A trigger covers sync.push and direct writes
-- alike; the share lock makes a direct write wait for a sync.finish_sealing() in progress.
create function sync.assert_not_sealed(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user_id = auth.uid() and exists (
    select 1 from sync.sealed_accounts where user_id = p_user_id and sealed_at is not null
  ) then
    raise exception 'update needed: this account is encrypted' using errcode = 'SG006';
  end if;
end;
$$;

create function sync.refuse_sealed_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from sync.accounts where user_id = new.user_id for share;
  if exists (
    select 1 from sync.sealed_accounts where user_id = new.user_id and sealed_at is not null
  ) then
    raise exception 'update needed: this account is encrypted' using errcode = 'SG006';
  end if;
  return new;
end;
$$;

revoke all on function sync.refuse_sealed_account() from public, anon, authenticated, service_role;

create trigger records_refuse_sealed
  before insert or update on sync.records
  for each row execute function sync.refuse_sealed_account();
create trigger setting_fields_refuse_sealed
  before insert or update on sync.setting_fields
  for each row execute function sync.refuse_sealed_account();

-- As in 20261210120000, plus the sealed check. Without it an old app would see an empty
-- account instead of "update needed".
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
  perform sync.assert_session_allowed();
  perform sync.assert_not_sealed(v_uid);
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

-- With a key, deleting needs the write proof. Copies that wait after a start-over are left
-- to their 7 days: whoever started over holds the new proof, not the old one. The parameter
-- is new, so the old signature goes; a call without it still reaches this function.
drop function sync.delete_my_data();
create function sync.delete_my_data(p_write_proof text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_generation bigint;
begin
  perform sync.lock_my_account();
  if exists (
    select 1 from sync.sealed_accounts where user_id = v_uid and key_no is not null
  ) then
    perform sync.delete_sealed_copy(v_uid, sync.assert_write_proof(p_write_proof));
    update sync.sealed_accounts set key_no = null, write_hash = null where user_id = v_uid;
  end if;

  update sync.accounts
  set generation = generation + 1, updated_at = now()
  where user_id = v_uid
  returning generation into v_generation;
  delete from sync.records where user_id = v_uid;
  delete from sync.setting_fields where user_id = v_uid;
  delete from sync.devices where user_id = v_uid;

  return jsonb_build_object('generation', v_generation);
end;
$$;

comment on function sync.delete_my_data(text) is
  'Bumps the caller''s generation and deletes their rows, devices, current encrypted copy and key. Needs the write proof once the account has a key (SG005). Copies waiting after a start-over keep their 7 days.';

revoke all on function
  sync.key_state(),
  sync.create_key(integer, text, uuid, text),
  sync.start_over(integer, text, uuid, text),
  sync.cancel_start_over(text),
  sync.change_key(text, integer, text, uuid, text),
  sync.put_key_slot(text, uuid, text, text, text),
  sync.delete_key_slot(text, uuid),
  sync.push_sealed(jsonb, bigint, integer, text),
  sync.pull_sealed(integer, bigint, integer),
  sync.finish_sealing(text, bigint),
  sync.assert_not_sealed(uuid),
  sync.delete_my_data(text)
from public, anon, authenticated, service_role;
grant execute on function
  sync.key_state(),
  sync.create_key(integer, text, uuid, text),
  sync.start_over(integer, text, uuid, text),
  sync.cancel_start_over(text),
  sync.change_key(text, integer, text, uuid, text),
  sync.put_key_slot(text, uuid, text, text, text),
  sync.delete_key_slot(text, uuid),
  sync.push_sealed(jsonb, bigint, integer, text),
  sync.pull_sealed(integer, bigint, integer),
  sync.finish_sealing(text, bigint),
  sync.assert_not_sealed(uuid),
  sync.delete_my_data(text)
to authenticated;

-- Deleting the auth user removes everything at once, waiting copies included.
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
  delete from sync.sealed_records where user_id = old.id;
  delete from sync.key_slots where user_id = old.id;
  delete from sync.retired_keys where user_id = old.id;
  delete from sync.sealed_accounts where user_id = old.id;
  return old;
end;
$$;

comment on function sync.purge_deleted_user() is
  'AFTER DELETE trigger on auth.users: removes marker, readable and encrypted rows, keys, devices and session bindings. Revocation history is kept.';

-- Nobody can cancel a start-over while the account is disabled, so its waiting copies are not
-- purged meanwhile, and enabling it starts their 7 days again.
create function sync.restart_waiting_copies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update sync.retired_keys set delete_after = now() + interval '7 days'
  where user_id = new.user_id;
  return new;
end;
$$;

revoke all on function sync.restart_waiting_copies() from public, anon, authenticated, service_role;

create trigger accounts_restart_waiting_copies
  after insert on sync.accounts
  for each row execute function sync.restart_waiting_copies();

create function sync.purge_sealed()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_retired sync.retired_keys%rowtype;
begin
  for v_retired in
    delete from sync.retired_keys r
    where r.delete_after <= now()
      and exists (select 1 from sync.accounts a where a.user_id = r.user_id)
    returning r.*
  loop
    perform sync.delete_sealed_copy(v_retired.user_id, v_retired.key_no);
  end loop;
  delete from sync.key_slots where expires_at <= now();
  delete from sync.sealed_records
  where deleted and deleted_on < (now() at time zone 'utc')::date - 180;
end;
$$;

comment on function sync.purge_sealed() is
  'Maintenance, hourly by pg_cron: deletes copies whose 7 days are over (not of disabled accounts), used-up transfer slots and deletion marks older than 180 days.';

revoke all on function sync.purge_sealed() from public, anon, authenticated, service_role;
grant execute on function sync.purge_sealed() to service_role;

-- The 7-day limit is a promise to the person, so it does not depend on a manual step.
create extension if not exists pg_cron;
select cron.schedule('sync-purge-sealed', '17 * * * *', 'select sync.purge_sealed()');
