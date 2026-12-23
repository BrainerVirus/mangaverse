-- Signed source catalogue for the provider store (#788, docs/source-catalog.md).
--
-- The server only stores and hands out envelopes: the signature is what a device trusts,
-- so nothing here verifies it. `envelope` is text, not jsonb, so devices receive the exact
-- bytes that were signed and cached.
--
-- No role gets direct table access, the service role included: reads go through
-- sync.get_catalog() and writes through sync.publish_catalog(). Removing a catalogue after
-- a key leak is done as the database owner (supabase/README.md).

create table sync.catalogs (
  channel      text not null,
  revision     bigint not null,
  envelope     text not null,
  published_at timestamptz not null default now(),
  primary key (channel, revision),
  constraint catalogs_channel_known check (channel in ('stable', 'nightly')),
  -- The app reads revisions as JavaScript numbers.
  constraint catalogs_revision_range check (revision between 1 and 9007199254740991),
  -- SOURCE_CATALOG_MAX_BYTES in packages/extensions/src/core/catalog/schema.ts.
  constraint catalogs_envelope_size check (octet_length(envelope) between 1 and 524288)
);

comment on table sync.catalogs is
  'Signed source catalogue envelopes by channel and revision. No direct access; use sync.get_catalog() and sync.publish_catalog().';

alter table sync.catalogs enable row level security;
alter table sync.catalogs force row level security;
revoke all on table sync.catalogs from public, anon, authenticated, service_role;

-- `unchanged` only on an exact match. A device can hold a higher revision than the server
-- after the owner removes a catalogue signed with a leaked key, and it must then receive
-- the recovery catalogue.
create or replace function sync.get_catalog(
  p_channel text,
  p_known_revision bigint default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_revision bigint;
  v_envelope text;
  v_published_at timestamptz;
begin
  perform sync.assert_session_allowed();
  if p_channel is null or p_channel not in ('stable', 'nightly') then
    raise exception 'unknown catalog channel' using errcode = '22023';
  end if;

  select c.revision, c.envelope, c.published_at
  into v_revision, v_envelope, v_published_at
  from sync.catalogs c
  where c.channel = p_channel
  order by c.revision desc
  limit 1;

  if not found then
    return jsonb_build_object('status', 'empty');
  end if;
  if v_revision = p_known_revision then
    return jsonb_build_object('status', 'unchanged', 'revision', v_revision);
  end if;
  return jsonb_build_object(
    'status', 'current',
    'revision', v_revision,
    'published_at', v_published_at,
    'envelope', v_envelope
  );
end;
$$;

comment on function sync.get_catalog(text, bigint) is
  'Newest catalogue of a channel: {status: current, revision, published_at, envelope}, {status: unchanged, revision} when p_known_revision is the newest, or {status: empty}. Session-gated (42501).';

revoke all on function sync.get_catalog(text, bigint) from public, anon, authenticated, service_role;
grant execute on function sync.get_catalog(text, bigint) to authenticated;

create or replace function sync.publish_catalog(
  p_channel text,
  p_revision bigint,
  p_envelope text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document jsonb;
  v_newest bigint;
  v_published_at timestamptz;
begin
  if p_channel is null or p_channel not in ('stable', 'nightly') then
    raise exception 'unknown catalog channel' using errcode = '22023';
  end if;
  if p_revision is null or p_revision not between 1 and 9007199254740991 then
    raise exception 'invalid catalog revision' using errcode = '22023';
  end if;
  if p_envelope is null or octet_length(p_envelope) not between 1 and 524288 then
    raise exception 'catalog envelope must be 1 byte to 512 KiB' using errcode = '22023';
  end if;
  -- Devices refuse an envelope whose own channel is another one, and a row filed under the
  -- wrong revision would break the "unchanged" answer.
  begin
    v_document := p_envelope::jsonb;
  exception when others then
    raise exception 'catalog envelope is not valid JSON' using errcode = '22023';
  end;
  if v_document -> 'channel' is distinct from to_jsonb(p_channel)
     or v_document -> 'revision' is distinct from to_jsonb(p_revision) then
    raise exception 'catalog envelope names another channel or revision'
      using errcode = '22023';
  end if;

  -- Serializes publishers of one channel, so the revision check holds until commit.
  perform pg_advisory_xact_lock(hashtextextended('sync.catalogs:' || p_channel, 0));
  select max(c.revision) into v_newest from sync.catalogs c where c.channel = p_channel;
  if p_revision <= v_newest then
    raise exception 'catalog revision is not higher than the published one'
      using errcode = 'SG003', detail = v_newest::text;
  end if;

  insert into sync.catalogs (channel, revision, envelope)
  values (p_channel, p_revision, p_envelope)
  returning published_at into v_published_at;

  return jsonb_build_object(
    'channel', p_channel,
    'revision', p_revision,
    'published_at', v_published_at
  );
end;
$$;

comment on function sync.publish_catalog(text, bigint, text) is
  'Stores a signed catalogue envelope. Service role only. SG003 refuses a revision that is not higher than the newest one of the channel (detail = that revision). It does not check the signature: scripts/sync/publish-catalog.mjs and every device do.';

revoke all on function sync.publish_catalog(text, bigint, text) from public, anon, authenticated, service_role;
grant execute on function sync.publish_catalog(text, bigint, text) to service_role;
