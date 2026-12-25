-- Invite proof: minting is owner-only, a code redeems once, expiry and unknown codes
-- fail, and sign-up being off is checked separately by scripts/sync/auth-signup.mjs.
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- The owner-side helper returns a 64-character code and stores only its hash.
select is(
  length(sync.mint_invite('11111111-1111-4111-8111-111111111111', interval '1 day')),
  64,
  'mint_invite returns a 64-character code'
);
select is(
  (select count(*) from sync.invites where created_by = '11111111-1111-4111-8111-111111111111'),
  1::bigint,
  'mint_invite stores the owner invite'
);

-- Privilege matrix: only the service role may mint, authenticated may redeem.
select is(
  has_schema_privilege('anon', 'sync', 'usage'),
  false,
  'anon has no usage on the sync schema'
);
select is(
  has_function_privilege('anon', 'sync.redeem_invite(text)', 'execute'),
  false,
  'anon cannot execute redeem_invite'
);
select is(
  has_function_privilege('authenticated', 'sync.redeem_invite(text)', 'execute'),
  true,
  'authenticated can execute redeem_invite'
);
select is(
  has_function_privilege('authenticated', 'sync.mint_invite(uuid,interval)', 'execute'),
  false,
  'authenticated cannot mint invites'
);
select is(
  has_function_privilege('authenticated', 'sync.push(jsonb,bigint)', 'execute'),
  true,
  'authenticated can execute push'
);
select is(
  has_function_privilege('authenticated', 'sync.pull(bigint,int)', 'execute'),
  true,
  'authenticated can execute pull'
);
select is(
  has_function_privilege('authenticated', 'sync.delete_my_data(text)', 'execute'),
  true,
  'authenticated can execute delete_my_data'
);
select is(
  has_function_privilege('authenticated', 'sync.purge_tombstones(interval)', 'execute'),
  false,
  'authenticated cannot run tombstone maintenance'
);

-- Known invite for the redemption tests.
insert into sync.invites (code_hash, created_by, expires_at)
values (
  encode(extensions.digest('invite-code-one-0123456789', 'sha256'), 'hex'),
  '11111111-1111-4111-8111-111111111111',
  now() + interval '1 day'
);

set local role authenticated;
set local request.jwt.claims =
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}';

create temp table redeem_one (result jsonb);
insert into redeem_one select sync.redeem_invite('invite-code-one-0123456789');
select is(
  (select result->>'invite_id' from redeem_one) is not null,
  true,
  'the first redemption succeeds'
);
select is(
  (select result->>'generation' from redeem_one),
  '0',
  'redemption creates the account marker with generation 0'
);

reset role;
select is(
  (select used_by from sync.invites where code_hash = encode(extensions.digest('invite-code-one-0123456789', 'sha256'), 'hex')),
  '22222222-2222-4222-8222-222222222222'::uuid,
  'the invite records the redeemer'
);
select is(
  (select count(*) from sync.accounts where user_id = '22222222-2222-4222-8222-222222222222'),
  1::bigint,
  'the redeemer has an account row'
);

-- A second user cannot reuse the same code.
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
select throws_ok(
  $sql$select sync.redeem_invite('invite-code-one-0123456789')$sql$,
  '22023',
  'invite already used',
  'a second redemption of the same invite fails'
);

-- An expired invite fails.
reset role;
insert into sync.invites (code_hash, created_by, created_at, expires_at)
values (
  encode(extensions.digest('expired-code-0123456789', 'sha256'), 'hex'),
  '11111111-1111-4111-8111-111111111111',
  now() - interval '2 hours',
  now() - interval '1 hour'
);
set local role authenticated;
set local request.jwt.claims =
  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}';
select throws_ok(
  $sql$select sync.redeem_invite('expired-code-0123456789')$sql$,
  '22023',
  'invite expired',
  'an expired invite fails'
);

-- An unknown code fails and creates no account.
select throws_ok(
  $sql$select sync.redeem_invite('unknown-code-value')$sql$,
  '22023',
  'invalid invite code',
  'an unknown invite code fails'
);
select is(
  (select count(*) from sync.accounts where user_id = '33333333-3333-4333-8333-333333333333'),
  0::bigint,
  'a failed redemption creates no account'
);

-- No JWT means no redemption.
reset role;
reset request.jwt.claims;
select throws_ok(
  $sql$select sync.redeem_invite('invite-code-one-0123456789')$sql$,
  '42501',
  'authentication required',
  'redemption without an authenticated caller fails'
);

select * from finish();
rollback;
