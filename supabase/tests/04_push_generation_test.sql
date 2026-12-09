begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

insert into sync.accounts (user_id) values ('11111111-1111-4111-8111-111111111111');
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

create temp table batch (records jsonb);
insert into batch values ('[{
  "collection": "categories",
  "record_key": "category",
  "hlc": "0000000000000001-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"name": "Keep reading"}
}, {
  "collection": "app_settings",
  "record_key": "global",
  "fields": {"explicitContent": {
    "hlc": "0000000000000001-000000",
    "device_id": "10000000-0000-4000-8000-000000000001",
    "value": true
  }}
}]');

select is(to_regprocedure('sync.push(jsonb)'), null::regprocedure, 'the old push signature is gone');
select is(
  jsonb_array_length(sync.push((select records from batch), 0)->'accepted'),
  2,
  'current generation accepts both merge paths'
);
select is((sync.delete_my_data()->>'generation')::bigint, 1::bigint, 'delete bumps generation');
select throws_ok(
  $$select sync.push((select records from batch), 0)$$,
  'SG001', 'sync account generation mismatch',
  'a pre-delete batch fails with the generation SQLSTATE'
);
select throws_ok(
  $$select sync.push((select records from batch), null)$$,
  'SG001', 'sync account generation mismatch',
  'null does not bypass the generation check'
);
select is_empty($$select 1 from sync.records$$, 'a rejected batch does not restore records');
select is_empty($$select 1 from sync.setting_fields$$, 'a rejected batch does not restore fields');
select is(
  jsonb_array_length(sync.push((select records from batch), 1)->'accepted'),
  2,
  'push at the new generation still merges'
);

-- Also cover removal of the marker itself (e.g. by the owner), not just delete_my_data.
reset role;
delete from sync.accounts where user_id = auth.uid();
set local role authenticated;
select throws_ok(
  $$select sync.push((select records from batch), 0)$$,
  '42501', 'sync account unavailable',
  'a caller with a removed account cannot push even at the default generation'
);
select throws_ok(
  $$select sync.delete_my_data()$$,
  '42501', 'sync account unavailable',
  'delete_my_data cannot recreate a missing account'
);
select * from finish();
rollback;
