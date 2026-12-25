-- RLS proof: user A cannot select, insert, update or delete user B's rows on every
-- table. Run through the psql runner (`pnpm test:sync`) or `supabase test db`.
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('44444444-4444-4444-8444-444444444444', 'guest-a@example.test'),
  ('55555555-5555-4555-8555-555555555555', 'guest-b@example.test');

-- Fixtures are written as the service role so forced RLS does not reject the setup.
set local role service_role;

insert into sync.accounts (user_id, generation) values
  ('11111111-1111-4111-8111-111111111111', 3),
  ('22222222-2222-4222-8222-222222222222', 7);

insert into sync.devices (user_id, device_id, cursor) values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 0);

insert into sync.records (user_id, collection, record_key, hlc, device_id, payload) values
  (
    '11111111-1111-4111-8111-111111111111',
    'library_entries',
    'a-record',
    '0000000000000001-000000',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '{"owner":"a"}'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'library_entries',
    'b-record',
    '0000000000000001-000000',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '{"owner":"b"}'
  );

insert into sync.setting_fields (user_id, collection, record_key, field, hlc, device_id, value) values
  (
    '11111111-1111-4111-8111-111111111111',
    'app_settings',
    'global',
    'explicitContent',
    '0000000000000001-000000',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'true'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'app_settings',
    'global',
    'explicitContent',
    '0000000000000001-000000',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'false'
  );

insert into sync.invites (user_id, code_hash, created_by, expires_at) values
  ('44444444-4444-4444-8444-444444444444', repeat('a', 64),
   '11111111-1111-4111-8111-111111111111', now() + interval '1 day'),
  ('55555555-5555-4555-8555-555555555555', repeat('b', 64),
   '22222222-2222-4222-8222-222222222222', now() + interval '1 day');

reset role;

set local role authenticated;
set local request.jwt.claims =
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

select is(
  auth.uid(),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'auth.uid() resolves the caller from the JWT claims'
);

-- records
select is((select count(*) from sync.records), 1::bigint, 'A sees only their own record');
select is(
  (select count(*) from sync.records where user_id = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'A cannot select B records'
);
select is_empty(
  $sql$update sync.records set payload = '{"hacked":true}'
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot update B records'
);
select is_empty(
  $sql$delete from sync.records
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot delete B records'
);
select throws_ok(
  $sql$insert into sync.records (user_id, collection, record_key, hlc, device_id, payload)
       values ('22222222-2222-4222-8222-222222222222', 'library_entries', 'forged',
               '0000000000000001-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{}')$sql$,
  '42501',
  null,
  'A cannot insert a record owned by B'
);

-- setting_fields
select is((select count(*) from sync.setting_fields), 1::bigint, 'A sees only their own setting field');
select is(
  (select count(*) from sync.setting_fields where user_id = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'A cannot select B setting fields'
);
select is_empty(
  $sql$update sync.setting_fields set value = 'false'
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot update B setting fields'
);
select is_empty(
  $sql$delete from sync.setting_fields
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot delete B setting fields'
);
select throws_ok(
  $sql$insert into sync.setting_fields (user_id, collection, record_key, field, hlc, device_id, value)
       values ('22222222-2222-4222-8222-222222222222', 'app_settings', 'global', 'lowMemoryMode',
               '0000000000000001-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'true')$sql$,
  '42501',
  null,
  'A cannot insert a setting field owned by B'
);

-- devices
select is((select count(*) from sync.devices), 1::bigint, 'A sees only their own device');
select is(
  (select count(*) from sync.devices where user_id = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'A cannot select B devices'
);
select is_empty(
  $sql$update sync.devices set cursor = 99
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot update B devices'
);
select is_empty(
  $sql$delete from sync.devices
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot delete B devices'
);
select throws_ok(
  $sql$insert into sync.devices (user_id, device_id)
       values ('22222222-2222-4222-8222-222222222222', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$sql$,
  '42501',
  null,
  'A cannot insert a device owned by B'
);

-- accounts
select is((select count(*) from sync.accounts), 1::bigint, 'A sees only their own account');
select is(
  (select count(*) from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'A cannot select B accounts'
);
select is_empty(
  $sql$update sync.accounts set updated_at = now()
       where user_id = '22222222-2222-4222-8222-222222222222' returning 1$sql$,
  'A cannot update B accounts'
);
select throws_ok(
  $sql$delete from sync.accounts
       where user_id = '22222222-2222-4222-8222-222222222222'$sql$,
  '42501', null, 'A cannot delete B accounts'
);
select throws_ok(
  $sql$delete from sync.accounts
       where user_id = '11111111-1111-4111-8111-111111111111'$sql$,
  '42501', null, 'A cannot delete their own account row either'
);
select throws_ok(
  $sql$insert into sync.accounts (user_id, generation)
       values ('99999999-9999-4999-8999-999999999999', 1)$sql$,
  '42501',
  null,
  'A cannot insert an account owned by another user'
);

-- invites (creator-scoped; authenticated has SELECT only)
select is((select count(*) from sync.invites), 1::bigint, 'A sees only invites they created');
select is(
  (select count(*) from sync.invites where created_by = '22222222-2222-4222-8222-222222222222'),
  0::bigint,
  'A cannot select B invites'
);
select throws_ok(
  $sql$insert into sync.invites (code_hash, created_by, expires_at)
       values (repeat('c', 64), '22222222-2222-4222-8222-222222222222', now() + interval '1 day')$sql$,
  '42501',
  null,
  'A cannot insert any invite directly'
);
select throws_ok(
  $sql$update sync.invites set expires_at = now() + interval '1 day'
       where created_by = '22222222-2222-4222-8222-222222222222'$sql$,
  '42501',
  null,
  'A cannot update invites directly'
);
select throws_ok(
  $sql$delete from sync.invites
       where created_by = '22222222-2222-4222-8222-222222222222'$sql$,
  '42501',
  null,
  'A cannot delete invites directly'
);

-- The service role is the only writer for fixtures and maintenance.
reset role;
set local role service_role;
select is(
  (select count(*) from sync.records),
  2::bigint,
  'service role sees both users for owner-side tooling'
);

select * from finish();
rollback;
