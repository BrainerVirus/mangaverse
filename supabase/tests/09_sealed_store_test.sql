-- Encrypted store (#764): own rows only, every change needs the write proof, a mailbox alone
-- cannot destroy data, and the merge matches sync.push without touching a row.
-- Run through the psql runner (`pnpm test:sync`).
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- Fixtures: base64 without line breaks, a proof per key, a body of a given size.
create function pg_temp.b64(p bytea) returns text language sql as
  $$select translate(encode(p, 'base64'), E'\n', '')$$;
create function pg_temp.bytes(p_seed text, p_size int) returns bytea language sql as
  $$select '\x01'::bytea || decode(repeat(lpad(to_hex(ascii(p_seed)), 2, '0'), p_size - 1), 'hex')$$;
create function pg_temp.proof(p text) returns text language sql as
  $$select pg_temp.b64(extensions.digest('proof ' || p, 'sha256'))$$;
create function pg_temp.hash(p text) returns text language sql as
  $$select pg_temp.b64(extensions.digest(extensions.digest('proof ' || p, 'sha256'), 'sha256'))$$;
create function pg_temp.tag(p text) returns text language sql as
  $$select pg_temp.b64(extensions.digest('tag ' || p, 'sha256'))$$;
create function pg_temp.wrapped(p text) returns text language sql as
  $$select pg_temp.b64(pg_temp.bytes(p, 61))$$;
create function pg_temp.slot(p int) returns uuid language sql as
  $$select ('50000000-0000-4000-8000-' || lpad(p::text, 12, '0'))::uuid$$;
create function pg_temp.sealed(
  p_tag text, p_ms bigint default 1000, p_seed text default 'a', p_over jsonb default '{}'
) returns jsonb language sql as $$
  select jsonb_build_object(
    'tag', pg_temp.tag(p_tag),
    'hlc', lpad(p_ms::text, 16, '0') || '-000000',
    'device_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'deleted', false,
    'body', pg_temp.b64(pg_temp.bytes(p_seed, 256))
  ) || p_over
$$;
create function pg_temp.push(
  p_row jsonb, p_key int default 1, p_proof text default 'a1', p_generation bigint default 0
) returns jsonb language sql as $$
  select sync.push_sealed(jsonb_build_array(p_row), p_generation, p_key, pg_temp.proof(p_proof))
$$;
create function pg_temp.reason(p_row jsonb) returns text language sql as
  $$select pg_temp.push(p_row) -> 'rejected' -> 0 ->> 'reason'$$;
create function pg_temp.act_as(p_user int) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', (array['11111111-1111-4111-8111-111111111111',
                  '22222222-2222-4222-8222-222222222222'])[p_user],
    'role', 'authenticated'
  )::text, true)
$$;

insert into auth.users (id, aud, role, email) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'seal-a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'seal-b@example.test');
insert into sync.accounts (user_id) values
  ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');

-- Every column of the schema, so a new one is a decision and not an accident. The readable
-- ones (records, setting_fields) go in slice E6.
select set_eq(
  $$select (table_name || ': ' || string_agg(column_name, ' ' order by column_name))::text collate "default"
    from information_schema.columns
    where table_schema = 'sync'
    group by table_name order by table_name$$,
  $$values
    ('accounts: created_at generation updated_at user_id'),
    ('catalogs: channel envelope published_at revision'),
    ('devices: cursor device_id label last_seen platform user_id'),
    ('invites: code_hash created_at created_by expires_at id revoked_at used_at user_id'),
    ('key_slots: credential_id expires_at key_no kind slot_id user_id wrapped'),
    ('records: collection deleted deleted_at device_id hlc payload record_key server_seq updated_at user_id'),
    ('retired_keys: delete_after key_no user_id write_hash'),
    ('sealed_accounts: key_no last_key_no sealed_at user_id write_hash'),
    ('sealed_limits: account_byte_limit singleton updated_at'),
    ('sealed_records: body deleted deleted_on device_id hlc key_no server_seq tag user_id'),
    ('session_access: device_id label last_seen_at platform registered_at revoked_at revoked_by session_id user_id'),
    ('session_cutover: required singleton updated_at'),
    ('session_revocations: actor_session_id device_id id revoked_at revoked_by session_id user_id'),
    ('setting_fields: collection device_id field hlc record_key server_seq updated_at user_id value'),
    ('usage: payload_bytes row_count table_name user_id')$$,
  'the server stores exactly the reviewed columns'
);
select is_empty(
  $$select c.relname from pg_class c
    where c.relnamespace = 'sync'::regnamespace and c.relkind = 'r'
      and not (c.relrowsecurity and c.relforcerowsecurity)$$,
  'every sync table has forced row level security'
);
select is_empty(
  $$select r.rolname, p.proname
    from pg_proc p, (values ('anon'), ('authenticated'), ('service_role')) as r(rolname)
    where p.pronamespace = 'sync'::regnamespace
      and p.proname in ('from_base64', 'lock_my_account', 'hash_write_proof', 'assert_write_proof',
                        'install_key', 'retire_current_key', 'delete_sealed_copy',
                        'refuse_sealed_account', 'restart_waiting_copies')
      and has_function_privilege(r.rolname, p.oid, 'execute')$$,
  'no client role can call an internal helper'
);
select is_empty(
  $$select p.proname from pg_proc p
    where p.pronamespace = 'sync'::regnamespace and has_function_privilege('anon', p.oid, 'execute')$$,
  'a signed-out caller can run nothing in sync'
);

set local role authenticated;
select pg_temp.act_as(1);

-- First key.
select is(
  sync.key_state(),
  '{"key_no":null,"last_key_no":0,"sealed":false,"slots":[],"waiting":[]}'::jsonb,
  'a new account has no key'
);
select throws_ok($$select sync.pull_sealed(1)$$, 'SG004', null, 'nothing to pull without a key');
select throws_ok(
  $$select sync.create_key(2, pg_temp.hash('a1'), pg_temp.slot(1), pg_temp.wrapped('a'))$$,
  'SG004', null, 'the first key number is 1'
);
select throws_ok(
  $$select sync.create_key(1, pg_temp.hash('a1'), pg_temp.slot(1), pg_temp.b64('short'))$$,
  '22023', 'invalid key', 'a key is not created without a well-formed recovery slot'
);
select lives_ok(
  $$select sync.create_key(1, pg_temp.hash('a1'), pg_temp.slot(1), pg_temp.wrapped('a'))$$,
  'A creates the key with its recovery slot'
);
select throws_ok(
  $$select sync.create_key(1, pg_temp.hash('x'), pg_temp.slot(2), pg_temp.wrapped('x'))$$,
  'SG004', null, 'a second device cannot make another key'
);
select is(
  sync.key_state() -> 'slots',
  jsonb_build_array(jsonb_build_object(
    'slot_id', pg_temp.slot(1), 'kind', 'recovery', 'key_no', 1,
    'wrapped', pg_temp.wrapped('a'), 'credential_id', null)),
  'the recovery slot comes back byte for byte'
);
select ok(
  position(pg_temp.hash('a1') in sync.key_state()::text) = 0, 'the write hash is never returned'
);

-- Push and merge.
select is(
  jsonb_array_length(pg_temp.push(pg_temp.sealed('one')) -> 'accepted'), 1, 'a sealed row is accepted'
);
select is(
  (select jsonb_build_object('tag', r -> 'tag', 'hlc', r -> 'hlc', 'device_id', r -> 'device_id',
                             'deleted', r -> 'deleted', 'body', r -> 'body')
   from jsonb_array_elements(sync.pull_sealed(1) -> 'rows') r),
  pg_temp.sealed('one'),
  'the row comes back exactly as it was sent'
);
select is(pg_temp.reason(pg_temp.sealed('one')), 'stale', 'the same clock again changes nothing');
select is(pg_temp.reason(pg_temp.sealed('one', 999)), 'stale', 'an older clock loses');
select is(
  pg_temp.reason(pg_temp.sealed('one', 1000, 'b',
    '{"device_id":"99999999-9999-4999-8999-999999999999"}')),
  'stale', 'at the same clock the lower device id loses'
);
select is(
  jsonb_array_length(pg_temp.push(pg_temp.sealed('one', 1000, 'c',
    '{"device_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}')) -> 'accepted'),
  1, 'at the same clock the higher device id wins'
);
select is(
  jsonb_array_length(pg_temp.push(pg_temp.sealed('one', 2000, 'd', '{"deleted":true}')) -> 'accepted'),
  1, 'a newer deletion wins'
);
select ok(
  (select deleted and deleted_on = (now() at time zone 'utc')::date from sync.sealed_records),
  'a deletion keeps its body and only the day'
);

-- Rows the server must refuse because it cannot repair them.
select is(
  pg_temp.reason(pg_temp.sealed('two', (extract(epoch from now()) * 1000)::bigint + 301000)),
  'clock_ahead', 'a clock over 5 minutes ahead is refused, not rewritten'
);
select is(
  pg_temp.reason(pg_temp.sealed('two', (extract(epoch from now()) * 1000)::bigint + 290000)),
  null, 'a clock under 5 minutes ahead is accepted'
);
select is(pg_temp.reason(pg_temp.sealed('bad', 1, 'a', '{"tag":"AAAA"}')), 'invalid_tag', 'short tag');
select is(pg_temp.reason('"text"'), 'invalid_tag', 'an item that is not a row');
select is(pg_temp.reason(pg_temp.sealed('bad', 1, 'a', '{"hlc":"1-0"}')), 'invalid_hlc', 'bad clock');
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a', '{"device_id":"AAAAAAAA-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}')),
  'invalid_device_id', 'an uppercase device id would come back changed'
);
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a', '{"deleted":"no"}')), 'invalid_deleted', 'bad flag'
);
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a', '{"body":"{\"title\":\"readable\"}"}')),
  'invalid_body', 'readable text is not a body'
);
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a',
    jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('a', 300))))),
  'invalid_body', 'a length that is not a padded size'
);
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a',
    jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('a', 2097152))))),
  'invalid_body', 'a body over 1 MiB'
);
select is(
  pg_temp.reason(pg_temp.sealed('bad', 1, 'a',
    jsonb_build_object('body', pg_temp.b64('\x02'::bytea || substr(pg_temp.bytes('a', 256), 2))))),
  'invalid_body', 'an unknown version byte'
);

-- Batches the server refuses whole.
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('three'), 1, 'wrong')$$, 'SG005', null, 'a wrong proof'
);
select throws_ok(
  $$select sync.push_sealed('[]', 0, 1, null)$$, 'SG005', null, 'no proof'
);
select throws_ok(
  $$select sync.push_sealed('[]', 0, 1, pg_temp.hash('a1'))$$,
  'SG005', null, 'the stored hash is not a proof'
);
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('three'), 2)$$, 'SG004', null, 'another key number'
);
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('three'), 1, 'a1', 1)$$, 'SG001', null, 'another generation'
);
select throws_ok(
  $$select sync.push_sealed(
      (select jsonb_agg(pg_temp.sealed('many ' || i)) from generate_series(1, 1001) i),
      0, 1, pg_temp.proof('a1'))$$,
  '22023', null, 'over 1000 rows'
);
select throws_ok(
  $$select sync.push_sealed(
      (select jsonb_agg(pg_temp.sealed('big ' || i, 1, 'a',
         jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('a', 1048576)))))
       from generate_series(1, 6) i),
      0, 1, pg_temp.proof('a1'))$$,
  'SG002', null, 'over 8 MiB'
);

-- Paging: by rows, and by size with at least one row per page.
select is(
  (select jsonb_build_array(jsonb_array_length(p -> 'rows'), p -> 'has_more')
   from sync.pull_sealed(1, 0, 1) p),
  '[1, true]'::jsonb, 'a page stops at the limit and says there is more'
);
select is(
  (select jsonb_build_array(jsonb_array_length(p -> 'rows'), p -> 'has_more')
   from sync.pull_sealed(1, (sync.pull_sealed(1, 0, 1) ->> 'cursor')::bigint, 1) p),
  '[1, false]'::jsonb, 'the next page starts at the cursor and is the last'
);
select lives_ok(
  $$select pg_temp.push(pg_temp.sealed('heavy ' || i, 1, 'a',
      jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('a', 1048576)))))
    from generate_series(1, 7) i$$,
  'seven rows of the largest size'
);
select is(
  (select jsonb_build_array(jsonb_array_length(p -> 'rows') < 9, p -> 'has_more')
   from sync.pull_sealed(1, 0, 1000) p),
  '[true, true]'::jsonb, 'a page stops before it gets too large'
);
select is(
  (with recursive pages as (
     select sync.pull_sealed(1, 0, 1000) as p
     union all
     select sync.pull_sealed(1, (p ->> 'cursor')::bigint, 1000) from pages where (p ->> 'has_more')::boolean
   ) select sum(jsonb_array_length(p -> 'rows')) from pages),
  9::bigint, 'following the cursor still reads every row'
);

-- Own rows only, and no direct change even to those.
select pg_temp.act_as(2);
select lives_ok(
  $$select sync.create_key(1, pg_temp.hash('b1'), pg_temp.slot(1), pg_temp.wrapped('b'))$$,
  'B has its own key 1'
);
select is((select count(*) from sync.sealed_records), 0::bigint, 'B cannot read A''s rows');
select is((select count(*) from sync.key_slots), 1::bigint, 'B cannot read A''s key slots');
select is(sync.pull_sealed(1) -> 'rows', '[]'::jsonb, 'B pulls nothing of A');
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('one', 9000), 1, 'a1')$$,
  'SG005', null, 'A''s proof does not work on B''s account'
);
select lives_ok(
  $$select pg_temp.push(pg_temp.sealed('one', 9000, 'z'), 1, 'b1')$$, 'B may use the same tag'
);
select pg_temp.act_as(1);
select is((select count(*) from sync.sealed_records), 9::bigint, 'A still has only its own rows');
select throws_ok(
  format('%s', statement), '42501', null, 'refused directly: ' || statement
) from (values
  ('insert into sync.sealed_records select * from sync.sealed_records limit 1'),
  ('update sync.sealed_records set hlc = hlc'),
  ('delete from sync.sealed_records'),
  ('insert into sync.key_slots select * from sync.key_slots'),
  ('update sync.key_slots set kind = kind'),
  ('delete from sync.key_slots'),
  ('select * from sync.sealed_accounts'),
  ('update sync.sealed_accounts set write_hash = null'),
  ('select * from sync.sealed_limits'),
  ('update sync.sealed_limits set account_byte_limit = 999999999'),
  ('select * from sync.retired_keys')
) as refused(statement);
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select sync.key_state()$$, '42501', null, 'no user, no key state');
select throws_ok($$select sync.pull_sealed(1)$$, '42501', null, 'no user, no rows');
select throws_ok($$select sync.push_sealed('[]', 0, 1, '')$$, '42501', null, 'no user, no push');
select pg_temp.act_as(1);

-- Key slots.
select throws_ok(
  $$select sync.put_key_slot(pg_temp.proof('x'), pg_temp.slot(3), 'transfer', pg_temp.wrapped('t'))$$,
  'SG005', null, 'adding a slot needs the proof'
);
select throws_ok(
  $$select sync.delete_key_slot(pg_temp.proof('x'), pg_temp.slot(1))$$,
  'SG005', null, 'removing a slot needs the proof'
);
select is(
  (sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(3), 'transfer', pg_temp.wrapped('t'))
    ->> 'expires_at')::timestamptz,
  now() + interval '5 minutes', 'a transfer slot lasts 5 minutes'
);
select throws_ok(
  $$select sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(4), 'passkey', pg_temp.wrapped('p'))$$,
  '22023', null, 'a passkey slot needs its credential id'
);
select throws_ok(
  $$select sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(4), 'password', pg_temp.wrapped('p'))$$,
  '22023', null, 'there is no password slot'
);
select lives_ok(
  $$select sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(5), 'recovery', pg_temp.wrapped('r'))$$,
  'a new recovery code'
);
select results_eq(
  $$select kind, slot_id from sync.key_slots order by kind$$,
  $$values ('recovery', pg_temp.slot(5)), ('transfer', pg_temp.slot(3))$$,
  'the new recovery slot replaced the old one'
);
select throws_ok(
  $$select sync.delete_key_slot(pg_temp.proof('a1'), pg_temp.slot(5))$$,
  '22023', null, 'the recovery slot cannot be removed'
);
select is(
  sync.delete_key_slot(pg_temp.proof('a1'), pg_temp.slot(3)) -> 'deleted', 'true'::jsonb,
  'a used transfer slot is removed'
);
select lives_ok(
  $$select sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(100 + i), 'transfer', pg_temp.wrapped('t'))
    from generate_series(1, 19) i$$, 'up to 20 slots'
);
select throws_ok(
  $$select sync.put_key_slot(pg_temp.proof('a1'), pg_temp.slot(200), 'transfer', pg_temp.wrapped('t'))$$,
  'SG008', null, 'not more'
);
reset role;
update sync.key_slots set expires_at = now() - interval '1 second' where kind = 'transfer';
set local role authenticated;
select is(
  jsonb_array_length(sync.key_state() -> 'slots'), 1, 'an expired transfer slot is not handed out'
);
select is((select count(*) from sync.key_slots), 1::bigint, 'nor readable directly');

-- Starting over with only the mailbox: nothing of the old copy is lost.
select throws_ok(
  $$select sync.delete_my_data()$$, 'SG005', null, 'a mailbox alone cannot delete the data'
);
select throws_ok(
  $$select sync.change_key(pg_temp.proof('x'), 2, pg_temp.hash('a2'), pg_temp.slot(6), pg_temp.wrapped('n'))$$,
  'SG005', null, 'nor change the key'
);
select lives_ok(
  $$select sync.start_over(2, pg_temp.hash('a2'), pg_temp.slot(6), pg_temp.wrapped('n'))$$,
  'starting over needs no proof'
);
select is(sync.pull_sealed(2) -> 'rows', '[]'::jsonb, 'the account starts empty');
select throws_ok($$select sync.pull_sealed(1)$$, 'SG004', null, 'the old key is not current');
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('one', 9000))$$, 'SG004', null, 'the old key cannot push'
);
select is(
  (select jsonb_agg(s -> 'key_no') from jsonb_array_elements(sync.key_state() -> 'slots') s),
  '[2, 1]'::jsonb, 'the old recovery slot is still offered'
);
select is(
  jsonb_array_length(pg_temp.push(pg_temp.sealed('one', 1, 'z'), 2, 'a2') -> 'accepted'), 1,
  'a newer row under another key does not block the same tag'
);
select lives_ok(
  $$select pg_temp.push(pg_temp.sealed('one', 9000, 'z'), 2, 'a2')$$, 'and it can be updated'
);
select is(
  (select hlc from sync.sealed_records
   where key_no = 1 and tag = extensions.digest('tag one', 'sha256')),
  '0000000000002000-000000', 'without changing the row of the waiting copy'
);
select throws_ok(
  $$delete from sync.accounts where user_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501', null, 'a mailbox alone cannot remove the account to keep the key holder from cancelling'
);
select lives_ok($$select pg_temp.push(pg_temp.sealed('new'), 2, 'a2')$$, 'the new copy takes rows');
select lives_ok(
  $$select sync.delete_my_data(pg_temp.proof('a2'))$$, 'the new proof deletes only the new copy'
);
select is(
  (select array_agg(distinct key_no) from sync.sealed_records), array[1], 'the old copy is untouched'
);
select throws_ok(
  $$select sync.cancel_start_over(pg_temp.proof('x'))$$, 'SG005', null, 'cancelling needs an old proof'
);
select is(
  sync.cancel_start_over(pg_temp.proof('a1')) -> 'key_no', '1'::jsonb,
  'a device with the old key brings the copy back'
);
select is(
  jsonb_array_length(sync.pull_sealed(1, 0, 2) -> 'rows'), 2, 'the old rows are readable again'
);
select throws_ok(
  $$select sync.start_over(2, pg_temp.hash('a3'), pg_temp.slot(7), pg_temp.wrapped('n'))$$,
  'SG004', null, 'a key number is never reused'
);

-- Cancelling sets the newer copy aside instead of deleting it.
select lives_ok(
  $$select sync.start_over(3, pg_temp.hash('a3'), pg_temp.slot(7), pg_temp.wrapped('n'))$$,
  'starting over again'
);
select lives_ok(
  $$select pg_temp.push(pg_temp.sealed('kept'), 3, 'a3', 1)$$, 'with a row in the new copy'
);
select lives_ok($$select sync.cancel_start_over(pg_temp.proof('a1'))$$, 'an old device cancels');
select lives_ok($$select sync.cancel_start_over(pg_temp.proof('a3'))$$, 'and that can be undone');
select is(jsonb_array_length(sync.pull_sealed(3) -> 'rows'), 1, 'with the new row intact');

-- Changing the key: the old one, known to a lost device, is gone for good.
select lives_ok(
  $$select sync.change_key(pg_temp.proof('a3'), 4, pg_temp.hash('a4'), pg_temp.slot(8), pg_temp.wrapped('n'))$$,
  'changing the key'
);
select throws_ok(
  $$select sync.cancel_start_over(pg_temp.proof('a3'))$$, 'SG005', null,
  'the replaced key cannot be brought back'
);
select is(
  (select count(*) from sync.sealed_records where key_no = 3), 0::bigint, 'its rows are deleted'
);
select is(
  sync.key_state() -> 'waiting' -> 0 -> 'key_no', '1'::jsonb,
  'an earlier waiting copy is not touched'
);
select lives_ok(
  $$select sync.start_over(4 + i, pg_temp.hash('s' || i), pg_temp.slot(300 + i), pg_temp.wrapped('s'))
    from generate_series(1, 4) i$$, 'up to 5 waiting copies'
);
select throws_ok(
  $$select sync.start_over(9, pg_temp.hash('s9'), pg_temp.slot(309), pg_temp.wrapped('s'))$$,
  'SG008', null, 'not more'
);

-- After 7 days.
reset role;
update sync.retired_keys set delete_after = now() where key_no = 1;
set local role authenticated;
select throws_ok(
  $$select sync.cancel_start_over(pg_temp.proof('a1'))$$, 'SG005', null, 'too late to cancel'
);
reset role;
insert into sync.sealed_records
  (user_id, tag, hlc, device_id, deleted, deleted_on, key_no, body, server_seq)
select '11111111-1111-4111-8111-111111111111', extensions.digest('mark ' || days, 'sha256'),
  '0000000000000001-000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true,
  (now() at time zone 'utc')::date - days, 8, pg_temp.bytes('m', 256), nextval('sync.server_seq')
from unnest(array[180, 181]) as days;
set local role service_role;
select lives_ok($$select sync.purge_sealed()$$, 'the maintenance role can purge');
reset role;
select is(
  (select count(*) from sync.sealed_records
   where user_id = '11111111-1111-4111-8111-111111111111' and key_no = 1),
  0::bigint, 'the waiting copy is deleted'
);
select is(
  (select count(*) from sync.key_slots
   where user_id = '11111111-1111-4111-8111-111111111111' and key_no = 1),
  0::bigint, 'with its slots'
);
select is(
  (select array_agg((now() at time zone 'utc')::date - deleted_on) from sync.sealed_records where deleted),
  array[180], 'deletion marks go after 180 days'
);
select is(
  (select count(*) from sync.sealed_records
   where user_id = '22222222-2222-4222-8222-222222222222'),
  1::bigint, 'B is not affected'
);
select ok(
  exists (select 1 from cron.job where jobname = 'sync-purge-sealed' and active),
  'the purge is scheduled'
);

-- Disabling and enabling an account keeps its key, and pauses the 7 days.
set local role authenticated;
select pg_temp.act_as(2);
select lives_ok(
  $$select sync.start_over(2, pg_temp.hash('b2'), pg_temp.slot(2), pg_temp.wrapped('n'))$$,
  'someone starts B over'
);
reset role;
update sync.retired_keys set delete_after = now() - interval '1 day'
where user_id = '22222222-2222-4222-8222-222222222222';
delete from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222';
select sync.purge_sealed();
set local role authenticated;
select pg_temp.act_as(2);
select throws_ok($$select sync.pull_sealed(1)$$, '42501', null, 'a disabled account cannot pull');
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('two'), 1, 'b1')$$, '42501', null, 'or push'
);
select is((select count(*) from sync.sealed_records), 0::bigint, 'or read its rows directly');
reset role;
insert into sync.accounts (user_id) values ('22222222-2222-4222-8222-222222222222');
select sync.purge_sealed();
select is(
  (select delete_after from sync.retired_keys
   where user_id = '22222222-2222-4222-8222-222222222222'),
  now() + interval '7 days', 'the waiting copy survived, with a full 7 days again'
);
set local role authenticated;
select lives_ok($$select sync.cancel_start_over(pg_temp.proof('b1'))$$, 'so B can still cancel');
select is(
  jsonb_array_length(sync.pull_sealed(1) -> 'rows'), 1, 'after enabling, the key still opens the data'
);

-- Per-account encrypted storage byte limit (#879): counts waiting copies too, raises SG009
-- on net growth over the cap, and still allows deletions and non-increasing replacements.
set local role authenticated;
select pg_temp.act_as(2);
select throws_ok(
  $$select sync.set_sealed_account_byte_limit(1024)$$, '42501', null,
  'authenticated cannot change the account byte limit'
);
reset role;
set local role service_role;
select throws_ok(
  $$select sync.set_sealed_account_byte_limit(128)$$, '22023', null,
  'limit below the minimum row size is refused'
);
select is(
  (sync.set_sealed_account_byte_limit(2048) ->> 'account_byte_limit')::bigint,
  2048::bigint, 'service role can tune the account byte limit'
);
reset role;
set local role authenticated;
select pg_temp.act_as(2);
-- B currently holds 1 row of 256 B under key 1 (total 256 B, limit 2048 B).
-- Add a 1024 B row (total 1280 B) and a 512 B row (total 1792 B).
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-big', 1000, 'q',
      jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('q', 1024)))),
    1, 'b1') -> 'accepted'),
  1, 'a row within the account byte limit is accepted'
);
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-mid', 1000, 'm',
      jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('m', 512)))),
    1, 'b1') -> 'accepted'),
  1, 'another row up to the limit is accepted'
);
-- Pushing a 512 B row would bring total to 2304 B > 2048 B -> SG009 and whole batch rolled back.
select throws_ok(
  $$select sync.push_sealed(
      jsonb_build_array(
        pg_temp.sealed('quota-fit', 1000, 'f'),
        pg_temp.sealed('quota-over', 1000, 'o',
          jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('o', 512))))
      ),
      0, 1, pg_temp.proof('b1'))$$,
  'SG009', null, 'a batch that exceeds the account byte limit is refused with SG009'
);
select is(
  (select count(*) from sync.sealed_records where key_no = 1),
  3::bigint, 'an SG009 refusal rolls back every row in the batch'
);
-- Fill right to the 2048 B limit with one 256 B row.
select is(
  jsonb_array_length(pg_temp.push(pg_temp.sealed('quota-exact', 1000, 'e'), 1, 'b1') -> 'accepted'),
  1, 'filling exactly to the limit succeeds'
);
-- At the limit: inserting a brand-new row (even with deleted = true) is refused (no quota bypass).
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('quota-new-tombstone', 1000, 't', '{"deleted":true}'), 1, 'b1')$$,
  'SG009', null, 'a new deletion mark cannot bypass the byte limit when full'
);
-- At the limit: a stale row is still rejected as stale, not SG009.
select is(
  pg_temp.push(pg_temp.sealed('quota-exact', 500, 'e'), 1, 'b1') -> 'rejected' -> 0 ->> 'reason',
  'stale', 'a stale row stays stale even when the account is full'
);
-- At the limit: replacing an existing row with an equal-size deletion still works.
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-exact', 2000, 'd', '{"deleted":true}'), 1, 'b1') -> 'accepted'),
  1, 'deleting an existing row still works when full'
);
-- At the limit: replacing a 1024 B row with a smaller 256 B row succeeds and frees 768 B.
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-big', 2000, 's'), 1, 'b1') -> 'accepted'),
  1, 'replacing a row with a smaller payload still works when full'
);
-- Now total is 1280 B (768 B free), so a 512 B row fits again (total 1792 B).
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-after-shrink', 1000, 'a',
      jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('a', 512)))),
    1, 'b1') -> 'accepted'),
  1, 'shrinking freed space for a later write'
);
-- Waiting copies from start_over count toward the limit!
-- B has 1792 B under key 1; starting over to key 3 leaves key 1 waiting (still 1792 B).
select lives_ok(
  $$select sync.start_over(3, pg_temp.hash('b3'), pg_temp.slot(30), pg_temp.wrapped('n'))$$,
  'B starts over with a waiting copy'
);
select throws_ok(
  $$select pg_temp.push(
      pg_temp.sealed('quota-waiting', 1000, 'w',
        jsonb_build_object('body', pg_temp.b64(pg_temp.bytes('w', 512)))),
      3, 'b3')$$,
  'SG009', null, 'waiting copies count toward the account byte limit'
);
-- Even when over the limit (e.g. limit lowered below current usage), shrinking still works.
reset role;
set local role service_role;
select lives_ok($$select sync.set_sealed_account_byte_limit(512)$$, 'lower limit below current usage');
reset role;
set local role authenticated;
select pg_temp.act_as(2);
select lives_ok($$select sync.cancel_start_over(pg_temp.proof('b1'))$$, 'bring key 1 back');
select is(
  jsonb_array_length(pg_temp.push(
    pg_temp.sealed('quota-mid', 2000, 'd', '{"deleted":true}'), 1, 'b1') -> 'accepted'),
  1, 'deleting a larger row still works when already over the limit'
);
select throws_ok(
  $$select pg_temp.push(pg_temp.sealed('quota-over-new', 1000, 'x'), 1, 'b1')$$,
  'SG009', null, 'growing is still refused when over the limit'
);
-- Restore the default 32 MiB limit.
reset role;
set local role service_role;
select is(
  (sync.set_sealed_account_byte_limit(33554432) ->> 'account_byte_limit')::bigint,
  33554432::bigint, 'restore default 32 MiB limit'
);

-- Deleting the user leaves nothing.
reset role;
delete from auth.users where id = '11111111-1111-4111-8111-111111111111';
select is(
  (select count(*) from sync.sealed_records where user_id = '11111111-1111-4111-8111-111111111111')
  + (select count(*) from sync.key_slots where user_id = '11111111-1111-4111-8111-111111111111')
  + (select count(*) from sync.retired_keys where user_id = '11111111-1111-4111-8111-111111111111')
  + (select count(*) from sync.sealed_accounts where user_id = '11111111-1111-4111-8111-111111111111'),
  0::bigint, 'deleting the user removes rows, slots and keys, waiting ones included'
);

select * from finish();
rollback;
