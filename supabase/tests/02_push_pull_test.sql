-- RPC proof: push merges by (hlc, device_id), pull honours the cursor, the server clamps
-- a clock far ahead, and delete_my_data touches only the caller and bumps generation.
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- B data and both account markers; written as the service role because fixtures bypass
-- forced RLS on purpose.
set local role service_role;
insert into sync.accounts (user_id, generation) values
  ('11111111-1111-4111-8111-111111111111', 3),
  ('22222222-2222-4222-8222-222222222222', 7);
insert into sync.records (user_id, collection, record_key, hlc, device_id, payload) values
  (
    '22222222-2222-4222-8222-222222222222',
    'library_entries',
    'b-record',
    '0000000000000001-000000',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '{"owner":"b"}'
  );
reset role;

set local role authenticated;
set local request.jwt.claims =
  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

create temp table push_result (result jsonb);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000001-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "1"}
}]$json$::jsonb, 3);

select is(
  jsonb_array_length((select result->'accepted' from push_result)),
  1,
  'push accepts a new record'
);
select is(
  jsonb_array_length((select result->'rejected' from push_result)),
  0,
  'push rejects nothing for a new record'
);
select is(
  (select payload->>'v' from sync.records where user_id = auth.uid()
    and collection = 'library_entries' and record_key = 'a-record'),
  '1',
  'push stores the payload'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "user_id": "22222222-2222-4222-8222-222222222222",
  "collection": "library_entries",
  "record_key": "spoofed-owner",
  "hlc": "0000000000000009-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "spoof"}
}]$json$::jsonb, 3);
select is(
  (select user_id from sync.records where user_id = auth.uid()
    and collection = 'library_entries' and record_key = 'spoofed-owner'),
  auth.uid(),
  'push ignores a client-supplied user_id and writes under the caller'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000002-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "2"}
}]$json$::jsonb, 3);

select is(
  (select result->'accepted'->0->>'hlc' from push_result),
  '0000000000000002-000000',
  'push accepts a newer HLC'
);
select is(
  (select payload->>'v' from sync.records where user_id = auth.uid()
    and collection = 'library_entries' and record_key = 'a-record'),
  '2',
  'the newer push wins'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000001-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "old"}
}]$json$::jsonb, 3);

select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'stale',
  'push rejects an older HLC as stale'
);
select is(
  (select payload->>'v' from sync.records where user_id = auth.uid()
    and collection = 'library_entries' and record_key = 'a-record'),
  '2',
  'a stale push does not overwrite the stored payload'
);

-- Same HLC: the higher device UUID wins deterministically.
truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000003-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "low"}
}]$json$::jsonb, 3);
select is(
  (select result->'accepted'->0->>'hlc' from push_result),
  '0000000000000003-000000',
  'the low device wins an unused HLC'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000003-000000",
  "device_id": "20000000-0000-4000-8000-000000000002",
  "payload": {"v": "high"}
}]$json$::jsonb, 3);
select is(
  (select payload->>'v' from sync.records where user_id = auth.uid()
    and collection = 'library_entries' and record_key = 'a-record'),
  'high',
  'the higher device UUID breaks an HLC tie'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "a-record",
  "hlc": "0000000000000003-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "lost"}
}]$json$::jsonb, 3);
select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'stale',
  'the lower device UUID loses an HLC tie'
);

-- Per-field settings merge independently.
truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "app_settings",
  "record_key": "global",
  "fields": {
    "explicitContent": {
      "hlc": "0000000000000004-000000",
      "device_id": "10000000-0000-4000-8000-000000000001",
      "value": true
    }
  }
}]$json$::jsonb, 3);
select is(
  (select result->'accepted'->0->'field' from push_result),
  '"explicitContent"'::jsonb,
  'push accepts a per-field setting'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "app_settings",
  "record_key": "global",
  "fields": {
    "explicitContent": {
      "hlc": "0000000000000003-000000",
      "device_id": "10000000-0000-4000-8000-000000000001",
      "value": false
    }
  }
}]$json$::jsonb, 3);
select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'stale',
  'an older per-field setting is rejected'
);

-- A clock far ahead is clamped to server time plus five minutes.
truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "library_entries",
  "record_key": "clock-record",
  "hlc": "9999999999999999-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {"v": "future"}
}]$json$::jsonb, 3);
select is(
  (select result->'accepted'->0->>'hlc' from push_result) < '9999999999999999-000000',
  true,
  'a clock far ahead is clamped, not stored as sent'
);
select matches(
  (select result->'accepted'->0->>'hlc' from push_result),
  '^[0-9]{16}-[0-9]{6}$',
  'the clamped HLC keeps the canonical format'
);

-- Invalid input is reported per item, not thrown.
truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "not_a_sync_collection",
  "record_key": "x",
  "hlc": "0000000000000001-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {}
}]$json$::jsonb, 3);
select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'unsupported_collection',
  'an unknown collection is rejected'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "app_settings",
  "record_key": "global",
  "hlc": "0000000000000001-000000",
  "device_id": "10000000-0000-4000-8000-000000000001",
  "payload": {}
}]$json$::jsonb, 3);
select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'fields_required',
  'a per-field collection without fields is rejected'
);

truncate push_result;
insert into push_result
select sync.push($json$[{
  "collection": "app_settings",
  "record_key": "global",
  "fields": {}
}]$json$::jsonb, 3);
select is(
  (select result->'rejected'->0->>'reason' from push_result),
  'invalid_fields',
  'an empty per-field batch is rejected'
);

-- Pull honours the cursor and never includes B.
create temp table pull_page_one (result jsonb);
insert into pull_page_one select sync.pull(0, 1);
select is(
  (select result->>'has_more' from pull_page_one),
  'true',
  'pull reports more rows when the limit is reached'
);
select is(
  (select jsonb_array_length(result->'records') + jsonb_array_length(result->'setting_fields')
   from pull_page_one),
  1,
  'pull returns at most p_limit rows across records and fields'
);
select ok(
  (select result ? 'server_time' from pull_page_one),
  'pull reports the server wall clock for HLC calibration'
);

create temp table pull_page_two (result jsonb);
insert into pull_page_two
select sync.pull((select (result->>'cursor')::bigint from pull_page_one), 100);
select is(
  (select result->>'has_more' from pull_page_two),
  'false',
  'a second pull from the returned cursor reaches the end'
);
select is(
  (select count(*) from jsonb_array_elements((select result->'records' from pull_page_two)) r
   where r->>'record_key' = 'b-record'),
  0::bigint,
  'pull never includes another user''s record'
);

-- delete_my_data clears only A, bumps A's generation, and leaves B intact.
select sync.delete_my_data();
select is(
  (select count(*) from sync.records where user_id = auth.uid()),
  0::bigint,
  'delete_my_data clears the caller''s records'
);
select is(
  (select count(*) from sync.setting_fields where user_id = auth.uid()),
  0::bigint,
  'delete_my_data clears the caller''s setting fields'
);
select is(
  (select generation from sync.accounts where user_id = auth.uid()),
  4::bigint,
  'delete_my_data increments the caller''s generation'
);

reset role;
set local role service_role;
select is(
  (select count(*) from sync.records where user_id = '22222222-2222-4222-8222-222222222222'),
  1::bigint,
  'delete_my_data leaves another user''s records intact'
);
select is(
  (select generation from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222'),
  7::bigint,
  'delete_my_data leaves another user''s generation intact'
);

select * from finish();
rollback;
