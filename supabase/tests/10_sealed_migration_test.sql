-- Upgrades a database that already holds readable data to the encrypted store (#764), then
-- walks one account through the move while an old app keeps writing. The runner replaces the
-- `--! migrations` lines with the real files. Everything, the rebuilt schema included, is
-- rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set client_min_messages = warning;
drop schema sync cascade;
--! migrations before 20261224230000
set search_path = public, extensions;
select no_plan();

insert into auth.users (id, aud, role, email) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'move-a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'move-b@example.test');
insert into sync.accounts (user_id, generation) values
  ('11111111-1111-4111-8111-111111111111', 4), ('22222222-2222-4222-8222-222222222222', 0);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'session_id', 'sess-' || left(p_user, 4)
  )::text, true)
$$;
-- What an installed app sends today: one record, one deletion mark, one setting.
create function pg_temp.old_push(p_ms int, p_generation bigint) returns jsonb language sql as $$
  select sync.push(jsonb_build_array(
    jsonb_build_object('collection', 'categories', 'record_key', 'cat',
      'hlc', lpad(p_ms::text, 16, '0') || '-000000',
      'device_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'payload', '{"name":"marker"}'::jsonb),
    jsonb_build_object('collection', 'saved_searches', 'record_key', 'gone', 'deleted', true,
      'hlc', lpad(p_ms::text, 16, '0') || '-000000',
      'device_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    jsonb_build_object('collection', 'app_settings', 'record_key', 'global', 'fields',
      jsonb_build_object('theme', jsonb_build_object('value', 'marker',
        'hlc', lpad(p_ms::text, 16, '0') || '-000000',
        'device_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')))
  ), p_generation)
$$;

set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'marker phone', 'ios') \gset
select pg_temp.old_push(1, 4) \gset
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'marker laptop', 'macos') \gset
select pg_temp.old_push(1, 0) \gset
reset role;
update sync.session_access set last_seen_at = '2026-11-30 23:59:59+00';

create temp table before_upgrade as
  select 'account ' || to_jsonb(a)::text as line from sync.accounts a
  union all select 'record ' || to_jsonb(r)::text from sync.records r
  union all select 'field ' || to_jsonb(f)::text from sync.setting_fields f
  union all select 'session ' || user_id || session_id || device_id || registered_at from sync.session_access;
grant select on before_upgrade to authenticated;
select is((select count(*) from before_upgrade), 10::bigint, 'the fixture holds every kind of row');

--! migrations from 20261224230000
set search_path = public, extensions;

select set_eq(
  $$select 'account ' || to_jsonb(a)::text from sync.accounts a
    union all select 'record ' || to_jsonb(r)::text from sync.records r
    union all select 'field ' || to_jsonb(f)::text from sync.setting_fields f
    union all select 'session ' || user_id || session_id || device_id || registered_at from sync.session_access$$,
  $$select line from before_upgrade$$,
  'the upgrade changes no account, row or session'
);
select is(
  (select array_agg(distinct last_seen_at) from sync.session_access), array['2026-11-30'::date],
  'last seen is cut to its UTC day'
);
select is_empty(
  $$select 1 from sync.devices d where to_jsonb(d)::text like '%marker%'
    union all select 1 from sync.session_access s where to_jsonb(s)::text like '%marker%'$$,
  'the device names are gone'
);

-- Before the move an installed app notices nothing.
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is(
  sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'marker phone', 'ios') ->> 'status',
  'active', 'an installed app still registers with a name and platform'
);
select is(jsonb_array_length(pg_temp.old_push(2, 4) -> 'accepted'), 3, 'and pushes');
create temp table copied as select sync.pull(0, 100) as page;
select is(
  (select jsonb_array_length(page -> 'records') + jsonb_array_length(page -> 'setting_fields') from copied),
  3, 'and pulls, deletion marks included'
);

-- The move. Another device's old app writes after the copy was read.
create function pg_temp.b64(p bytea) returns text language sql as
  $$select translate(encode(p, 'base64'), E'\n', '')$$;
create function pg_temp.proof() returns text language sql as
  $$select pg_temp.b64(extensions.digest('proof', 'sha256'))$$;
select throws_ok(
  $$select sync.finish_sealing(pg_temp.proof(), 0)$$, 'SG004', null, 'no key, nothing to finish'
);
select lives_ok(
  $$select sync.create_key(1,
      pg_temp.b64(extensions.digest(extensions.digest('proof', 'sha256'), 'sha256')),
      '50000000-0000-4000-8000-000000000001', pg_temp.b64('\x01'::bytea || decode(repeat('ab', 60), 'hex')))$$,
  'the updated app makes the key'
);
select is(
  jsonb_array_length(sync.push_sealed((
    select jsonb_agg(jsonb_build_object(
      'tag', pg_temp.b64(extensions.digest(coalesce(r ->> 'field', r ->> 'record_key'), 'sha256')),
      'hlc', r -> 'hlc', 'device_id', r -> 'device_id',
      'deleted', coalesce((r ->> 'deleted')::boolean, false),
      'body', pg_temp.b64('\x01'::bytea || decode(repeat('cd', 255), 'hex'))))
    from copied, jsonb_array_elements((page -> 'records') || (page -> 'setting_fields')) r
  ), 4, 1, pg_temp.proof()) -> 'accepted'),
  3, 'the copy keeps every clock and device id'
);
select is(
  jsonb_array_length(pg_temp.old_push(3, 4) -> 'accepted'), 3, 'an old app writes in the middle'
);
select throws_ok(
  $$select sync.finish_sealing('AAAA', 9007199254740991)$$, 'SG005', null, 'finishing needs the proof'
);
select throws_ok(
  $$select sync.finish_sealing(pg_temp.proof(), (select (page ->> 'cursor')::bigint from copied))$$,
  'SG007', null, 'the late write stops the deletion'
);
select is((select count(*) from sync.records), 2::bigint, 'and nothing was deleted');
select lives_ok(
  $$select sync.finish_sealing(pg_temp.proof(), (sync.pull(0, 100) ->> 'cursor')::bigint)$$,
  'after copying again it finishes'
);
select lives_ok(
  $$select sync.finish_sealing(pg_temp.proof(), 0)$$, 'finishing twice is harmless'
);
select is(
  (select count(*) from sync.records) + (select count(*) from sync.setting_fields),
  0::bigint, 'no readable row is left'
);
select is(jsonb_array_length(sync.pull_sealed(1) -> 'rows'), 3, 'the encrypted copy is there');

-- From then on old apps are told to update, by every path.
select throws_ok($$select sync.pull(0, 100)$$, 'SG006', null, 'old pull');
select throws_ok($$select pg_temp.old_push(4, 4)$$, 'SG006', null, 'old push');
select throws_ok(
  $$select sync.push('[{"collection":"app_settings","record_key":"g","fields":{"a":{"value":1,
      "hlc":"0000000000000009-000000","device_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}}}]', 4)$$,
  'SG006', null, 'old push of a setting'
);
select throws_ok(
  $$insert into sync.records (user_id, collection, record_key, hlc, device_id, payload)
    values ('11111111-1111-4111-8111-111111111111', 'categories', 'x', '0000000000000009-000000',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{}')$$,
  'SG006', null, 'a direct write'
);
select throws_ok($$select sync.delete_my_data()$$, 'SG005', null, 'old delete-my-data');
select lives_ok($$select sync.delete_my_data(pg_temp.proof())$$, 'a delete with the proof');
select is(
  sync.key_state(),
  '{"key_no":null,"last_key_no":1,"sealed":true,"slots":[],"waiting":[]}'::jsonb,
  'leaves no key, and the account stays closed to readable data'
);

-- An account that has not moved is not affected.
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select is(jsonb_array_length(sync.pull(0, 100) -> 'records'), 2, 'the other account still pulls');
select is(jsonb_array_length(pg_temp.old_push(5, 0) -> 'accepted'), 3, 'and pushes');
select is(
  sync.delete_my_data() ->> 'generation', '1', 'and deletes its data the old way, without a proof'
);

select * from finish();
rollback;
