-- Source catalogue (#788): only provisioned, unrevoked sessions read it, only the service
-- role publishes, nobody touches the table, and a revision can only go up.
-- Run through the psql runner (`pnpm test:sync`).
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- A local stack may hold catalogues from manual use; the rollback puts them back.
delete from sync.catalogs;

set local role service_role;
insert into sync.accounts (user_id) values ('a8a8a8a8-0000-4000-8000-000000000001');
reset role;

create function pg_temp.envelope(p_channel text, p_revision bigint, p_note text default '')
returns text language sql as $$
  select format('{"revision": %s,  "channel":"%s", "note":"%s"}', p_revision, p_channel, p_note)
$$;

-- Grants.
select ok(
  not has_table_privilege(r.role, 'sync.catalogs', p.privilege),
  format('%s has no %s on sync.catalogs', r.role, p.privilege)
)
from unnest(array['anon', 'authenticated', 'service_role']) as r(role),
     unnest(array['select', 'insert', 'update', 'delete', 'truncate']) as p(privilege);
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class
   where oid = 'sync.catalogs'::regclass),
  'row-level security is enabled and forced'
);
select is(
  (select array_agg(r.role order by r.role)
   from unnest(array['anon', 'authenticated', 'service_role']) as r(role)
   where has_function_privilege(r.role, 'sync.get_catalog(text, bigint)', 'execute')),
  array['authenticated'], 'only authenticated may call get_catalog'
);
select is(
  (select array_agg(r.role order by r.role)
   from unnest(array['anon', 'authenticated', 'service_role']) as r(role)
   where has_function_privilege(r.role, 'sync.publish_catalog(text, bigint, text)', 'execute')),
  array['service_role'], 'only the service role may call publish_catalog'
);

set local role anon;
select throws_ok(
  $$select sync.get_catalog('stable', null)$$,
  '42501', null, 'an anonymous caller is refused'
);
reset role;

-- Nothing published yet.
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"a8a8a8a8-0000-4000-8000-000000000001","role":"authenticated","session_id":"cat-a"}';
select is(
  sync.get_catalog('stable', null),
  '{"status":"empty"}'::jsonb, 'an unpublished channel reports empty'
);
select throws_ok(
  $$select sync.publish_catalog('stable', 1, '{"channel":"stable","revision":1}')$$,
  '42501', null, 'a signed-in user cannot publish'
);
select throws_ok(
  $$select * from sync.catalogs$$,
  '42501', null, 'a signed-in user cannot read the table'
);
reset role;

-- Publishing.
set local role service_role;
select is(
  sync.publish_catalog('stable', 5, pg_temp.envelope('stable', 5)) - 'published_at',
  '{"channel":"stable","revision":5}'::jsonb, 'the service role publishes'
);
select throws_ok(
  $$select sync.publish_catalog('stable', 4, pg_temp.envelope('stable', 4))$$,
  'SG003', 'catalog revision is not higher than the published one',
  'a lower revision is refused'
);
select throws_ok(
  $$select sync.publish_catalog('stable', 5, pg_temp.envelope('stable', 5, 'other'))$$,
  'SG003', null, 'the same revision with other content is refused'
);
select lives_ok(
  $$select sync.publish_catalog('nightly', 2, pg_temp.envelope('nightly', 2))$$,
  'each channel has its own revisions'
);
select throws_ok(
  $$select sync.publish_catalog('stable', 6, pg_temp.envelope('nightly', 6))$$,
  '22023', 'catalog envelope names another channel or revision',
  'a nightly envelope cannot be filed as stable'
);
select throws_ok(
  $$select sync.publish_catalog('stable', 6, pg_temp.envelope('stable', 7))$$,
  '22023', 'catalog envelope names another channel or revision',
  'the envelope revision must match'
);
select throws_ok(
  format('select sync.publish_catalog(%L, %s, %L)', c.channel, c.revision, c.envelope),
  '22023', c.message, c.label
)
from (values
  ('beta', '6', '{"channel":"beta","revision":6}', 'unknown catalog channel', 'an unknown channel is refused'),
  (null, '6', '{"revision":6}', 'unknown catalog channel', 'a missing channel is refused'),
  ('stable', '0', '{"channel":"stable","revision":0}', 'invalid catalog revision', 'revision 0 is refused'),
  ('stable', 'null', '{"channel":"stable"}', 'invalid catalog revision', 'a missing revision is refused'),
  ('stable', '9007199254740992', '{"channel":"stable","revision":9007199254740992}',
   'invalid catalog revision', 'a revision JavaScript cannot hold is refused'),
  ('stable', '6', 'not json', 'catalog envelope is not valid JSON', 'text that is not JSON is refused'),
  ('stable', '6', '[]', 'catalog envelope names another channel or revision', 'a JSON array is refused'),
  ('stable', '6', null, 'catalog envelope must be 1 byte to 512 KiB', 'a missing envelope is refused')
) as c(channel, revision, envelope, message, label);

-- The limit counts bytes: `é` is two.
select throws_ok(
  $$select sync.publish_catalog('stable', 6,
      pg_temp.envelope('stable', 6, repeat('é', 262144)))$$,
  '22023', 'catalog envelope must be 1 byte to 512 KiB', 'an envelope over 512 KiB is refused'
);
select lives_ok(
  $$select sync.publish_catalog('stable', 6, pg_temp.envelope('stable', 6,
      repeat('a', 524288 - octet_length(pg_temp.envelope('stable', 6)))))$$,
  'an envelope of exactly 512 KiB is accepted'
);
select throws_ok(
  $$delete from sync.catalogs$$,
  '42501', null, 'the service role cannot delete catalogues directly'
);
select lives_ok(
  $$select sync.publish_catalog('stable', 7, pg_temp.envelope('stable', 7, 'ñ'))$$,
  'a higher revision is accepted'
);
reset role;

-- Reading.
set local role authenticated;
select is(
  sync.get_catalog('stable', null) - 'published_at',
  jsonb_build_object('status', 'current', 'revision', 7,
                     'envelope', '{"revision": 7,  "channel":"stable", "note":"ñ"}'),
  'the newest envelope comes back with its exact text'
);
select is(
  sync.get_catalog('stable', 5) ->> 'revision',
  '7', 'an older known revision gets the newest one'
);
select is(
  sync.get_catalog('stable', 7),
  '{"status":"unchanged","revision":7}'::jsonb, 'the newest known revision gets no envelope'
);
select is(
  sync.get_catalog('stable', 9007199254740991) ->> 'status',
  'current', 'a device ahead of the server still gets the envelope (key leak recovery)'
);
select is(
  sync.get_catalog('nightly', null) ->> 'revision',
  '2', 'channels do not mix'
);
select throws_ok(
  $$select sync.get_catalog('beta', null)$$,
  '22023', 'unknown catalog channel', 'reading an unknown channel is refused'
);

-- Session gate.
select lives_ok(
  $$select sync.register_session('a8a8a8a8-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Phone', 'ios')$$,
  'session A registers'
);
set local request.jwt.claims =
  '{"sub":"a8a8a8a8-0000-4000-8000-000000000001","role":"authenticated","session_id":"cat-b"}';
select lives_ok(
  $$select sync.register_session('a8a8a8a8-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Laptop', 'macos')$$,
  'session B registers'
);
set local request.jwt.claims =
  '{"sub":"a8a8a8a8-0000-4000-8000-000000000001","role":"authenticated","session_id":"cat-a"}';
select lives_ok($$select sync.revoke_session('cat-b')$$, 'A revokes B');
select is(
  sync.get_catalog('stable', 7) ->> 'status',
  'unchanged', 'A still reads the catalogue'
);
set local request.jwt.claims =
  '{"sub":"a8a8a8a8-0000-4000-8000-000000000001","role":"authenticated","session_id":"cat-b"}';
select throws_ok(
  $$select sync.get_catalog('stable', null)$$,
  '42501', 'session revoked', 'a revoked session is refused'
);
set local request.jwt.claims =
  '{"sub":"b8b8b8b8-0000-4000-8000-000000000002","role":"authenticated","session_id":"cat-c"}';
select throws_ok(
  $$select sync.get_catalog('stable', null)$$,
  '42501', 'sync account unavailable', 'an unprovisioned user is refused'
);
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(
  $$select sync.get_catalog('stable', null)$$,
  '42501', 'sync account unavailable', 'a token without a user is refused'
);
reset role;

select * from finish();
rollback;
