-- Invite links (#764 P2): one link per invited account, used once, valid for 7 days.
--
-- `sync.invites` held the invite-code flow that has been dormant since #482. It becomes the
-- link's table, tied to the account the owner created for the invitee:
--
-- 1. The server never sees the link's token here, only its SHA-256 hash, and the hash is
--    deleted as soon as the link is used, replaced or found expired.
-- 2. A link opens an account only until its first sign-in, however that happened. After that
--    it would be a second way into someone's account, so it stops working.
-- 3. Disabling an account removes its `sync.accounts` marker, which closes its links for good:
--    enabling the account again does not bring them back.
-- 4. Only the service role (the `accounts` Edge Function and the owner's CLI) may call these.
--    The old `redeem_invite` was open to every signed-in user, so it has to go: anyone with a
--    link could have marked it as used by themself.

drop function if exists sync.redeem_invite(text);
drop function if exists sync.mint_invite(uuid, interval);

-- Old codes name no account and have no function left to redeem them.
delete from sync.invites;

alter table sync.invites
  drop constraint invites_used_pair,
  drop column used_by,
  alter column code_hash drop not null,
  alter column created_by drop not null,
  add column user_id uuid not null references auth.users (id) on delete cascade,
  add column revoked_at timestamptz,
  add constraint invites_closed_without_hash
    check (code_hash is null or (used_at is null and revoked_at is null));

create unique index invites_one_open_link on sync.invites (user_id) where code_hash is not null;
create index invites_user_idx on sync.invites (user_id);

comment on table sync.invites is
  'Invite links. Only the SHA-256 hash of an open link is stored; it is deleted when the link is used, replaced or expired.';

-- True while an invite link may open this account: it is enabled and nobody has signed in yet.
create or replace function sync.invite_link_allowed(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from sync.accounts a where a.user_id = p_user_id)
    and exists (select 1 from auth.users u where u.id = p_user_id and u.last_sign_in_at is null);
$$;

create or replace function sync.mint_invite_link(
  p_user_id uuid,
  p_code_hash text,
  p_created_by uuid default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expires_at timestamptz := now() + interval '7 days';
begin
  -- Two mints for one account take turns, so the later link is the only open one.
  perform 1 from sync.accounts where user_id = p_user_id for no key update;
  if not sync.invite_link_allowed(p_user_id) then
    raise exception 'account cannot be invited' using errcode = '22023';
  end if;

  update sync.invites set code_hash = null
  where code_hash is not null and expires_at <= now();
  update sync.invites set code_hash = null, revoked_at = now()
  where user_id = p_user_id and code_hash is not null;

  insert into sync.invites (user_id, code_hash, created_by, expires_at)
  values (p_user_id, p_code_hash, p_created_by, v_expires_at);
  return v_expires_at;
end;
$$;

comment on function sync.mint_invite_link(uuid, text, uuid) is
  'Opens a 7-day invite link for an account nobody has signed in to and closes its earlier one. Service role only.';

create or replace function sync.peek_invite_link(p_code_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('user_id', i.user_id, 'expires_at', i.expires_at)
  from sync.invites i
  where i.code_hash = p_code_hash
    and i.expires_at > now()
    and sync.invite_link_allowed(i.user_id);
$$;

comment on function sync.peek_invite_link(text) is
  'The account and expiry of an open invite link, or null. Changes nothing. Service role only.';

-- One statement: of two uses at once, the second waits for the row and then finds no hash.
create or replace function sync.redeem_invite_link(p_code_hash text)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  update sync.invites i
  set used_at = now(), code_hash = null
  where i.code_hash = p_code_hash
    and i.expires_at > now()
    and sync.invite_link_allowed(i.user_id)
  returning jsonb_build_object('invite_id', i.id, 'user_id', i.user_id);
$$;

comment on function sync.redeem_invite_link(text) is
  'Uses an open invite link once and returns its account, or null. Service role only.';

create or replace function sync.restore_invite_link(p_invite_id uuid, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update sync.invites i
  set used_at = null, code_hash = p_code_hash
  where i.id = p_invite_id
    and i.used_at is not null
    and i.revoked_at is null
    and i.expires_at > now()
    and not exists (
      select 1 from sync.invites o where o.user_id = i.user_id and o.code_hash is not null
    );
  return found;
end;
$$;

comment on function sync.restore_invite_link(uuid, text) is
  'Reopens a link that was used but could not sign anyone in. Service role only.';

-- Also closes a link in the middle of being used, so `restore_invite_link` cannot reopen it.
create or replace function sync.close_invite_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update sync.invites set code_hash = null, revoked_at = now()
  where user_id = old.user_id and revoked_at is null;
  return null;
end;
$$;

create trigger accounts_close_invite_links
  after delete on sync.accounts
  for each row execute function sync.close_invite_links();

revoke all on function sync.close_invite_links() from public, anon, authenticated;
revoke all on function sync.invite_link_allowed(uuid) from public, anon, authenticated;
revoke all on function sync.mint_invite_link(uuid, text, uuid) from public, anon, authenticated;
revoke all on function sync.peek_invite_link(text) from public, anon, authenticated;
revoke all on function sync.redeem_invite_link(text) from public, anon, authenticated;
revoke all on function sync.restore_invite_link(uuid, text) from public, anon, authenticated;
grant execute on function sync.mint_invite_link(uuid, text, uuid) to service_role;
grant execute on function sync.peek_invite_link(text) to service_role;
grant execute on function sync.redeem_invite_link(text) to service_role;
grant execute on function sync.restore_invite_link(uuid, text) to service_role;
