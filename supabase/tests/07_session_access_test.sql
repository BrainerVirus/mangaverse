-- S5 exit proof at the database: two sessions on one account, a third on
-- another; revoke B from A and every privileged surface refuses B (pull, push,
-- direct REST writes, re-registration under a changed device id, list) while A
-- keeps working and C never sees either row. Delete-my-data and marker
-- disable/re-enable cannot resurrect B; a fresh session id can register. The
-- registration-phase cutover flag then requires registration when flipped.
-- Run through the psql runner (`pnpm test:sync`).
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

insert into auth.users (id, aud, role, email) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   's5-a@example.test'),
  ('c3c3c3c3-0000-4000-8000-000000000003', 'authenticated', 'authenticated',
   's5-c@example.test');

set local role service_role;
insert into sync.accounts (user_id, generation) values
  ('a1a1a1a1-0000-4000-8000-000000000001', 3),
  ('c3c3c3c3-0000-4000-8000-000000000003', 7);
reset role;

select ok(
  not has_table_privilege('authenticated', 'sync.session_access', 'insert'),
  'authenticated has no direct insert on sync.session_access'
);
select ok(
  not has_table_privilege('authenticated', 'sync.session_revocations', 'select'),
  'authenticated has no direct select on sync.session_revocations'
);
select ok(
  not has_function_privilege('authenticated', 'sync.session_state_for(uuid, text)', 'execute'),
  'authenticated cannot probe other sessions via session_state_for'
);

-- A and B are two sessions of account 1 (different devices); C is account 2.
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-a-0001"}';
select is(
  sync.register_session(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Phone A', 'ios'
  ) ->> 'status',
  'active', 'session A registers bound to its device'
);
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select is(
  sync.register_session(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos'
  ) ->> 'status',
  'active', 'session B registers bound to its device'
);
set local request.jwt.claims =
  '{"sub":"c3c3c3c3-0000-4000-8000-000000000003","role":"authenticated","session_id":"sess-c-0003"}';
select is(
  sync.register_session(
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Tablet C', 'android'
  ) ->> 'status',
  'active', 'session C registers on the other account'
);

-- Listing is scoped to the caller's own account.
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-a-0001"}';
select is(
  jsonb_array_length(sync.list_sessions() -> 'sessions'),
  2, 'A lists its own two sessions'
);
select ok(
  (sync.list_sessions() -> 'sessions') @> '[{"session_ref":"sess-b-0002","status":"active","current":false}]'::jsonb,
  'A sees B active and not current'
);
select ok(
  not ((sync.list_sessions() -> 'sessions') @> '[{"session_ref":"sess-c-0003"}]'::jsonb),
  'A never sees C'
);
set local request.jwt.claims =
  '{"sub":"c3c3c3c3-0000-4000-8000-000000000003","role":"authenticated","session_id":"sess-c-0003"}';
select is(
  jsonb_array_length(sync.list_sessions() -> 'sessions'),
  1, 'C lists only its own session'
);
select ok(
  not ((sync.list_sessions() -> 'sessions') @> '[{"session_ref":"sess-a-0001"}]'::jsonb),
  'C never sees A'
);

-- Installed apps still send a name and a platform; neither is stored or returned (#764).
select ok(
  not (sync.list_sessions()::text ~ 'Phone A|Laptop B|label|platform'),
  'device names and platforms are not kept'
);
select ok(
  (sync.list_sessions() -> 'sessions' -> 0 ->> 'last_seen_at') ~ '^\d{4}-\d{2}-\d{2}$',
  'last seen is a day, not a moment'
);

-- No direct DML on the protected tables from a valid session.
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-a-0001"}';
select throws_ok(
  $$insert into sync.session_access (user_id, session_id, device_id)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'sess-x-9999',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$,
  '42501', null, 'direct insert into session_access is refused'
);
select throws_ok(
  $$delete from sync.session_revocations
    where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'$$,
  '42501', null, 'direct delete on session_revocations is refused'
);

-- A revokes B. Idempotent.
select is(
  sync.revoke_session('sess-b-0002') ->> 'status',
  'revoked', 'A revokes B'
);
select is(
  sync.revoke_session('sess-b-0002') ->> 'already_revoked',
  'true', 'revoking B again is idempotent'
);
select throws_ok(
  $$select sync.revoke_session('sess-c-0003')$$,
  '22023', 'session not found',
  'A cannot revoke a session of another account by guessing its reference'
);

-- Every privileged surface now refuses B's (still validly signed) token.
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select is(
  sync.session_state() ->> 'status',
  'revoked', 'the broker/gateway state read reports B revoked (definitive, not fail-open)'
);
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'session revoked', 'B cannot pull with its old JWT'
);
select throws_ok(
  $$select sync.push(
      '[{"collection":"categories","record_key":"cat-b","hlc":"0000001700000001-000000",
         "device_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","payload":{"name":"B"}}]'::jsonb,
      3)$$,
  '42501', 'session revoked', 'B cannot push with its old JWT'
);
select throws_ok(
  $$insert into sync.records (user_id, collection, record_key, hlc, device_id, payload)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'categories', 'cat-b2',
            '0000001700000000-000000', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '{}')$$,
  '42501', null, 'B cannot write records directly over REST'
);
select throws_ok(
  $$insert into sync.devices (user_id, device_id)
    values ('a1a1a1a1-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd')$$,
  '42501', null, 'B cannot write a device row directly over REST'
);
select is(
  (select count(*) from sync.accounts),
  0::bigint, 'B sees no account marker over direct REST'
);
select throws_ok(
  $$select sync.register_session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos')$$,
  '42501', 'session revoked', 'B cannot re-register (heartbeat is refused)'
);
select throws_ok(
  $$select sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Phone A', 'ios')$$,
  '42501', 'session revoked', 'B cannot re-register under a changed device_id'
);
select throws_ok(
  $$select sync.list_sessions()$$,
  '42501', 'session revoked', 'B cannot list sessions'
);
select throws_ok(
  $$select sync.delete_my_data()$$,
  '42501', 'session revoked', 'B cannot run delete-my-data'
);

-- A is untouched; its session stays bound to its own device.
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-a-0001"}';
select is(
  sync.session_state() ->> 'status',
  'active', 'A still reports active after revoking B'
);
select lives_ok(
  $$select sync.push(
      '[{"collection":"categories","record_key":"cat-a","hlc":"0000001700000001-000000",
         "device_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","payload":{"name":"A"}}]'::jsonb,
      3)$$,
  'A can still push'
);
select is(
  jsonb_array_length(sync.pull(0, 100) -> 'records'),
  1, 'A can still pull its record'
);
select is(
  sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null, 'ios') ->> 'status',
  'active', 'A heartbeat (register without label) keeps the binding'
);
select throws_ok(
  $$select sync.register_session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos')$$,
  '42501', 'session device mismatch',
  'A cannot rebind its session to a changed device_id'
);
select ok(
  (sync.list_sessions() -> 'sessions') @> '[{"session_ref":"sess-b-0002","status":"revoked"}]'::jsonb,
  'A now sees B as revoked'
);

-- Delete-my-data by A cannot resurrect B; neither can marker disable/re-enable.
select is(
  sync.delete_my_data() ->> 'generation',
  '4', 'A deletes its sync data (generation bumps, devices wiped)'
);
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select throws_ok(
  $$select sync.register_session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos')$$,
  '42501', 'session revoked', 'delete-my-data did not resurrect B'
);
reset role;
set local role service_role;
delete from sync.accounts where user_id = 'a1a1a1a1-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select throws_ok(
  $$select sync.register_session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos')$$,
  '42501', 'sync account unavailable', 'with the marker disabled B is refused at registration'
);
reset role;
set local role service_role;
insert into sync.accounts (user_id, generation)
  values ('a1a1a1a1-0000-4000-8000-000000000001', 4);
select throws_ok(
  $$update sync.session_revocations set revoked_by = user_id where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'$$,
  '42501', 'session revocations are immutable',
  'even the service role cannot rewrite revocation history outside the purge'
);
select throws_ok(
  $$select sync.purge_revoked_sessions(now())$$,
  '22023', null, 'the retention purge refuses a cutoff inside the 30-day floor'
);
reset role;
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select throws_ok(
  $$select sync.register_session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop B', 'macos')$$,
  '42501', 'session revoked', 'marker re-enable did not resurrect B'
);

-- A fresh invited OTP issues a new session id, which registers and pulls.
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-d-0004"}';
select is(
  sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Phone A', 'ios') ->> 'status',
  'active', 'a fresh OTP session (new session_id) registers'
);
select lives_ok(
  $$select sync.pull(0, 100)$$,
  'the fresh session can pull'
);

-- Cutover: required mode refuses missing/unregistered claims; registration
-- (as a fresh sign-in would do) restores access; revoked stays revoked.
reset role;
set local role service_role;
select sync.set_session_access_required(true);
reset role;
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'session not registered',
  'after cutover a token without a session claim is refused (never substitute a client id)'
);
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-e-0005"}';
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'session not registered',
  'after cutover an unregistered session is refused'
);
select lives_ok(
  $$select sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Phone A', 'ios')$$,
  'an unregistered session registers at sign-in even in required mode'
);
select lives_ok(
  $$select sync.pull(0, 100)$$,
  'the newly registered session pulls in required mode'
);
set local request.jwt.claims =
  '{"sub":"a1a1a1a1-0000-4000-8000-000000000001","role":"authenticated","session_id":"sess-b-0002"}';
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'session revoked', 'B stays revoked in required mode'
);
reset role;
set local role service_role;
select sync.set_session_access_required(false);
reset role;

-- Full offboarding: deleting C's auth user drops its binding and marker but
-- keeps revocation history for account 1.
delete from auth.users where id = 'c3c3c3c3-0000-4000-8000-000000000003';
select is(
  (select count(*) from sync.session_access
   where user_id = 'c3c3c3c3-0000-4000-8000-000000000003'),
  0::bigint, 'offboarding C removes its session binding'
);
select ok(
  exists (select 1 from sync.session_revocations
          where user_id = 'a1a1a1a1-0000-4000-8000-000000000001'
            and session_id = 'sess-b-0002'),
  'revocation history survives offboarding of another user'
);
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"c3c3c3c3-0000-4000-8000-000000000003","role":"authenticated","session_id":"sess-c-0003"}';
select throws_ok(
  $$select sync.pull(0, 100)$$,
  '42501', 'sync account unavailable', 'offboarded C cannot pull with its old JWT'
);
reset role;

select * from finish();
rollback;
