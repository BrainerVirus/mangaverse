-- Upgrades a database that holds device names (#764, plan section 9.6). The runner replaces the
-- `--! migrations` lines with the real files. Everything is rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set client_min_messages = warning;
drop schema sync cascade;
--! migrations before 20261226090000
insert into sync.accounts (user_id) values ('11111111-1111-4111-8111-111111111111');
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","session_id":"sess-1111"}', true);
select sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'marker phone', 'ios');
update sync.session_access set last_seen_at = '2026-11-30 23:59:59+00';

--! migrations from 20261226090000
set search_path = public, extensions;
select no_plan();
select is(
  (select last_seen_at from sync.session_access), '2026-11-30'::date, 'last seen is cut to its UTC day'
);
select is_empty(
  $$select 1 from sync.devices d where to_jsonb(d)::text ~ 'marker|ios'
    union all select 1 from sync.session_access s where to_jsonb(s)::text ~ 'marker|ios'$$,
  'the device names and platforms are gone'
);
set local role authenticated;
select is(
  sync.register_session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'marker phone', 'ios') ->> 'status',
  'active', 'the session survives, and an installed app still registers with a name'
);

select * from finish();
rollback;
