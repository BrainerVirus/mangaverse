-- Invite links: only the service role handles them, a link works once, and it ends when it is
-- replaced, expires, or its account is disabled or signed in to. Sign-up being off is checked
-- separately by scripts/sync/auth-signup.mjs.
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- Nobody but the service role may touch an invite link.
select is(
  has_schema_privilege('anon', 'sync', 'usage'),
  false,
  'anon has no usage on the sync schema'
);
select is(
  (select count(*)
   from unnest(array['anon', 'authenticated']) as r(role),
        unnest(array[
          'sync.invite_link_allowed(uuid)',
          'sync.close_invite_links()',
          'sync.mint_invite_link(uuid,text,uuid)',
          'sync.peek_invite_link(text)',
          'sync.redeem_invite_link(text)',
          'sync.restore_invite_link(uuid,text)'
        ]) as f(signature)
   where has_function_privilege(r.role, f.signature, 'execute')),
  0::bigint,
  'no client role can run an invite link function'
);
select is(
  has_function_privilege('service_role', 'sync.redeem_invite_link(text)', 'execute'),
  true,
  'the service role can redeem an invite link'
);
select hasnt_function('sync', 'redeem_invite', 'the old code redemption is gone');
select hasnt_function('sync', 'mint_invite', 'the old code minting is gone');
select is(
  has_function_privilege('authenticated', 'sync.push(jsonb,bigint)', 'execute'),
  true,
  'authenticated can execute push'
);
select is(
  has_function_privilege('authenticated', 'sync.pull(bigint,int)', 'execute'),
  true,
  'authenticated can execute pull'
);
select is(
  has_function_privilege('authenticated', 'sync.delete_my_data(text)', 'execute'),
  true,
  'authenticated can execute delete_my_data'
);
select is(
  has_function_privilege('authenticated', 'sync.purge_tombstones(interval)', 'execute'),
  false,
  'authenticated cannot run tombstone maintenance'
);

-- Three invited accounts: a guest, an account the owner disabled (no marker), and one that has
-- already signed in.
insert into auth.users (id, email, last_sign_in_at) values
  ('22222222-2222-4222-8222-222222222222', 'guest@example.test', null),
  ('33333333-3333-4333-8333-333333333333', 'disabled@example.test', null),
  ('44444444-4444-4444-8444-444444444444', 'reader@example.test', now());
insert into sync.accounts (user_id) values
  ('22222222-2222-4222-8222-222222222222'),
  ('44444444-4444-4444-8444-444444444444');

set local role service_role;

select is(
  sync.mint_invite_link('22222222-2222-4222-8222-222222222222', repeat('a', 64)),
  now() + interval '7 days',
  'a link lasts seven days'
);
select is(
  sync.peek_invite_link(repeat('a', 64)) ->> 'user_id',
  '22222222-2222-4222-8222-222222222222',
  'an open link names its account'
);
select is(
  sync.peek_invite_link(repeat('a', 64)) is not null,
  true,
  'looking at a link does not use it'
);
select is(sync.peek_invite_link(repeat('f', 64)), null, 'an unknown link opens nothing');
select is(sync.redeem_invite_link(repeat('f', 64)), null, 'an unknown link cannot be used');

-- A new link closes the earlier one.
select sync.mint_invite_link('22222222-2222-4222-8222-222222222222', repeat('b', 64));
select is(sync.redeem_invite_link(repeat('a', 64)), null, 'the replaced link stops working');

create temp table redeemed (result jsonb);
insert into redeemed select sync.redeem_invite_link(repeat('b', 64));
select is(
  (select result ->> 'user_id' from redeemed),
  '22222222-2222-4222-8222-222222222222',
  'the newest link works'
);
select is(sync.redeem_invite_link(repeat('b', 64)), null, 'a link works once');
select is(sync.peek_invite_link(repeat('b', 64)), null, 'a used link opens nothing');

reset role;
select is(
  (select count(*) from sync.invites where code_hash is not null),
  0::bigint,
  'no hash is kept for a used or replaced link'
);
set local role service_role;

-- A link whose sign-in failed can be used again, but never one that was replaced.
select is(
  sync.restore_invite_link((select (result ->> 'invite_id')::uuid from redeemed), repeat('b', 64)),
  true,
  'a used link can be reopened'
);
select is(
  sync.redeem_invite_link(repeat('b', 64)) ->> 'invite_id',
  (select result ->> 'invite_id' from redeemed),
  'a reopened link works once more'
);
select sync.mint_invite_link('22222222-2222-4222-8222-222222222222', repeat('c', 64));
select is(
  sync.restore_invite_link((select (result ->> 'invite_id')::uuid from redeemed), repeat('b', 64)),
  false,
  'a link is not reopened beside a newer one'
);

-- Signing in another way, disabling and expiry each end the link.
reset role;
update auth.users set last_sign_in_at = now() where email = 'guest@example.test';
set local role service_role;
select is(sync.peek_invite_link(repeat('c', 64)), null, 'the link ends at the first sign-in');
select is(sync.redeem_invite_link(repeat('c', 64)), null, 'and cannot be used after it');
reset role;
update auth.users set last_sign_in_at = null where email = 'guest@example.test';
delete from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222';
set local role service_role;
select is(sync.redeem_invite_link(repeat('c', 64)), null, 'a disabled account cannot use its link');

-- Enabling the account again revives neither an open link nor one that was being used.
reset role;
insert into sync.accounts (user_id) values ('22222222-2222-4222-8222-222222222222');
set local role service_role;
select is(sync.peek_invite_link(repeat('c', 64)), null, 'enabling an account keeps its old link closed');
select sync.mint_invite_link('22222222-2222-4222-8222-222222222222', repeat('d', 64));
create temp table in_use as select sync.redeem_invite_link(repeat('d', 64)) as result;
reset role;
delete from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222';
insert into sync.accounts (user_id) values ('22222222-2222-4222-8222-222222222222');
set local role service_role;
select is(
  sync.restore_invite_link((select (result ->> 'invite_id')::uuid from in_use), repeat('d', 64)),
  false,
  'a link in use when its account was disabled is not reopened'
);

select sync.mint_invite_link('22222222-2222-4222-8222-222222222222', repeat('e', 64));
reset role;
update sync.invites
set created_at = now() - interval '8 days', expires_at = now() - interval '1 second'
where code_hash = repeat('e', 64);
set local role service_role;
select is(sync.peek_invite_link(repeat('e', 64)), null, 'an expired link opens nothing');
select is(sync.redeem_invite_link(repeat('e', 64)), null, 'an expired link cannot be used');

select throws_ok(
  $sql$select sync.mint_invite_link('33333333-3333-4333-8333-333333333333', repeat('d', 64))$sql$,
  '22023',
  'account cannot be invited',
  'a disabled account gets no link'
);
select throws_ok(
  $sql$select sync.mint_invite_link('44444444-4444-4444-8444-444444444444', repeat('d', 64))$sql$,
  '22023',
  'account cannot be invited',
  'an account somebody signed in to gets no link'
);

-- Removing the account removes its invites.
reset role;
delete from auth.users where email = 'guest@example.test';
select is(
  (select count(*) from sync.invites where user_id = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'a removed account leaves no invites'
);

select * from finish();
rollback;
