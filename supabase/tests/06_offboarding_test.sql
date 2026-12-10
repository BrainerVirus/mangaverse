-- Offboarding proof (A10, FU11): deleting an auth user purges its sync rows and its
-- still-signed token is refused by pull, push and direct writes; another user is
-- untouched. Run through the psql runner (`pnpm test:sync`).
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

select ok(
  exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'auth.users'::regclass
      and t.tgname = 'sync_purge_deleted_user'
      and not t.tgisinternal
      and t.tgenabled <> 'D'
  ),
  'auth.users has an enabled sync purge trigger'
);
select ok(
  not has_function_privilege('authenticated', 'sync.purge_deleted_user()', 'execute'),
  'authenticated cannot call the purge trigger function'
);

-- Two auth users, as the admin API would create them.
insert into auth.users (id, aud, role, email) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'offboard-a@example.test'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
   'offboard-b@example.test');

-- Provisioning and data, written as the service role.
set local role service_role;
insert into sync.accounts (user_id, generation) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 2),
  ('b2b2b2b2-0000-4000-8000-000000000002', 5);
insert into sync.devices (user_id, device_id) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into sync.records (user_id, collection, record_key, hlc, device_id, payload) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'categories', 'cat-a',
   '0000001700000000-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{"name":"A"}'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'categories', 'cat-b',
   '0000001700000000-000000', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{"name":"B"}');
insert into sync.setting_fields (user_id, collection, record_key, field, hlc, device_id, value)
values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'app_settings', 'app', 'theme',
   '0000001700000000-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '"dark"'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'app_settings', 'app', 'theme',
   '0000001700000000-000000', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '"light"');
reset role;

-- Before deletion A can pull its own rows.
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  jsonb_array_length(sync.pull(0, 100)->'records'),
  1,
  'a provisioned user pulls its record before deletion'
);
reset role;

-- The owner deletes A. The admin API runs the same DELETE as supabase_auth_admin; the
-- live path is proven by scripts/sync/offboarding.mjs.
delete from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001';

select is(
  (select count(*) from sync.accounts where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  0::bigint, 'the deleted user''s marker is gone'
);
select is(
  (select count(*) from sync.records where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  0::bigint, 'the deleted user''s records are gone'
);
select is(
  (select count(*) from sync.setting_fields
   where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  0::bigint, 'the deleted user''s setting fields are gone'
);
select is(
  (select count(*) from sync.devices where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  0::bigint, 'the deleted user''s devices are gone'
);

-- Isolation: B is untouched.
select is(
  (select generation from sync.accounts where user_id = 'b2b2b2b2-0000-4000-8000-000000000002'),
  5::bigint, 'another user''s marker and generation are intact'
);
select is(
  (select count(*) from sync.records where user_id = 'b2b2b2b2-0000-4000-8000-000000000002'),
  1::bigint, 'another user''s records are intact'
);
select is(
  (select count(*) from sync.setting_fields
   where user_id = 'b2b2b2b2-0000-4000-8000-000000000002'),
  1::bigint, 'another user''s setting fields are intact'
);
select is(
  (select count(*) from sync.devices where user_id = 'b2b2b2b2-0000-4000-8000-000000000002'),
  1::bigint, 'another user''s devices are intact'
);

-- A's token is still validly signed; every sync path refuses it.
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'sync account unavailable',
  'the deleted user cannot pull'
);
select throws_ok(
  $$select sync.push(
      '[{"collection":"categories","record_key":"cat-a","hlc":"0000001700000001-000000",
         "device_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","payload":{"name":"A2"}}]'::jsonb,
      2)$$,
  '42501', 'sync account unavailable',
  'the deleted user cannot push'
);
select throws_ok(
  $$insert into sync.records (user_id, collection, record_key, hlc, device_id, payload)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'categories', 'cat-a2',
            '0000001700000000-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{}')$$,
  '42501', null,
  'the deleted user cannot recreate records directly'
);
select throws_ok(
  $$insert into sync.setting_fields
      (user_id, collection, record_key, field, hlc, device_id, value)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'app_settings', 'app', 'lang',
            '0000001700000000-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '"en"')$$,
  '42501', null,
  'the deleted user cannot recreate setting fields directly'
);
select throws_ok(
  $$insert into sync.devices (user_id, device_id)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$,
  '42501', null,
  'the deleted user cannot recreate devices directly'
);
select throws_ok(
  $$insert into sync.accounts (user_id)
    values ('a1a1a1a1-0000-4000-8000-000000000001')$$,
  '42501', null,
  'the deleted user cannot recreate its marker'
);

-- B keeps full access.
set local request.jwt.claims =
  '{"sub":"b2b2b2b2-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  jsonb_array_length(sync.pull(0, 100)->'records'),
  1,
  'another user still pulls its record'
);
select lives_ok(
  $$insert into sync.devices (user_id, device_id)
    values ('b2b2b2b2-0000-4000-8000-000000000002', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$,
  'a provisioned user can still register a device directly'
);
reset role;

select * from finish();
rollback;
