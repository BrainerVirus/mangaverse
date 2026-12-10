-- Pull reports the server wall clock too (#508, FU6).
--
-- A device that has nothing to push still needs a server time reference before its next
-- edit: otherwise a behind-clock device stamps that edit at its wrong local wall time and
-- a correct-clock device's earlier edit wins. `sync.push` already returns `server_time`;
-- adding it to `sync.pull` lets a pull-only sync calibrate as well. This changes only the
-- JSON body of the existing RPC: no table, column or index moves.

create or replace function sync.pull(p_cursor bigint default 0, p_limit int default 500)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_limit int;
begin
  if v_uid is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_cursor is null or p_cursor < 0 then
    raise exception 'cursor must be >= 0' using errcode = '22023';
  end if;
  v_limit := greatest(1, least(coalesce(p_limit, 500), 1000));

  return (
    with page as (
      select r.server_seq, 'record'::text as kind, (to_jsonb(r) - 'user_id') as payload_row
      from sync.records r
      where r.user_id = v_uid and r.server_seq > p_cursor
      union all
      select s.server_seq, 'field'::text, (to_jsonb(s) - 'user_id')
      from sync.setting_fields s
      where s.user_id = v_uid and s.server_seq > p_cursor
    ),
    ordered as (
      select * from page order by server_seq limit v_limit + 1
    ),
    limited as (
      select * from ordered order by server_seq limit v_limit
    )
    select jsonb_build_object(
      'cursor', coalesce((select max(server_seq) from limited), p_cursor),
      'has_more', exists (select 1 from ordered offset v_limit),
      'records', coalesce(
        (select jsonb_agg(payload_row order by server_seq) from limited where kind = 'record'),
        '[]'::jsonb
      ),
      'setting_fields', coalesce(
        (select jsonb_agg(payload_row order by server_seq) from limited where kind = 'field'),
        '[]'::jsonb
      ),
      'server_time', now()
    )
  );
end;
$$;

comment on function sync.pull(bigint, int) is
  'Returns the caller''s rows with server_seq > p_cursor, ordered by server_seq, plus the server wall clock, as JSON.';

revoke all on function sync.pull(bigint, int) from public;
grant execute on function sync.pull(bigint, int) to authenticated, service_role;
