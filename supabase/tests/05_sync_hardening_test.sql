-- Hardening proof from the #501 audit: the accounts marker insert is service-role-only,
-- `generation` is writable only by delete_my_data, and sync.push enforces an aggregate
-- 8 MiB batch cap before any write. Run through the psql runner (`pnpm test:sync`).
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- Fixture marker written as the service role: the only provisioning path.
set local role service_role;
insert into sync.accounts (user_id, generation) values
  ('11111111-1111-4111-8111-111111111111', 3);
reset role;

set local role authenticated;
set local request.jwt.claims =
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

-- SEC-SYNC-1: the marker cannot be re-created by its owner.
select throws_ok(
  $sql$insert into sync.accounts (user_id)
       values ('11111111-1111-4111-8111-111111111111')$sql$,
  '42501',
  null,
  'an authenticated user cannot insert its own sync marker'
);

-- SEC-SYNC-2: generation is server-owned; other account columns keep working.
select throws_ok(
  $sql$update sync.accounts set generation = 99
       where user_id = '11111111-1111-4111-8111-111111111111'$sql$,
  '42501',
  null,
  'an authenticated user cannot update its generation'
);
select lives_ok(
  $sql$update sync.accounts set updated_at = now()
       where user_id = '11111111-1111-4111-8111-111111111111'$sql$,
  'ordinary account-row updates still work'
);

-- SEC-SYNC-3: over-cap first, so the zero-write assertion cannot pass on leftover rows.
create temp table over_cap (records jsonb);
insert into over_cap
select jsonb_agg(jsonb_build_object(
  'collection', 'library_entries',
  'record_key', 'over-' || i,
  'hlc', '0000000000000001-000000',
  'device_id', '10000000-0000-4000-8000-000000000001',
  'payload', jsonb_build_object('blob', repeat('a', 1040000))
))
from generate_series(1, 9) as i;

select ok(
  octet_length((select records from over_cap)::text) > 8388608,
  'the over-cap fixture really is above 8 MiB'
);
select throws_ok(
  $sql$select sync.push((select records from over_cap), 3)$sql$,
  'SG002',
  'push batch exceeds the 8 MiB limit',
  'an over-cap batch is rejected with SG002'
);
select is(
  (select count(*) from sync.records where user_id = auth.uid()),
  0::bigint,
  'the over-cap batch wrote nothing'
);

create temp table at_cap (records jsonb);
insert into at_cap
select jsonb_agg(jsonb_build_object(
  'collection', 'library_entries',
  'record_key', 'at-' || i,
  'hlc', '0000000000000001-000000',
  'device_id', '10000000-0000-4000-8000-000000000001',
  'payload', jsonb_build_object('blob', repeat('a', 1040000))
))
from generate_series(1, 8) as i;

select ok(
  octet_length((select records from at_cap)::text) <= 8388608,
  'the at-cap fixture really is at or below 8 MiB'
);
select is(
  jsonb_array_length(sync.push((select records from at_cap), 3)->'accepted'),
  8,
  'an at-cap batch is accepted'
);
select is(
  (select count(*) from sync.records where user_id = auth.uid()),
  8::bigint,
  'the at-cap batch wrote all eight records'
);

-- The security-definer delete RPC is still the one generation writer.
select is(
  (sync.delete_my_data()->>'generation')::bigint,
  4::bigint,
  'delete_my_data still bumps the generation'
);
select is(
  (select count(*) from sync.records where user_id = auth.uid()),
  0::bigint,
  'delete_my_data still clears the caller''s records'
);

reset role;

-- The service role still provisions markers (script and redemption path).
set local role service_role;
select lives_ok(
  $sql$insert into sync.accounts (user_id)
       values ('99999999-9999-4999-8999-999999999999')$sql$,
  'the service role can still insert a marker'
);
reset role;

select * from finish();
rollback;
