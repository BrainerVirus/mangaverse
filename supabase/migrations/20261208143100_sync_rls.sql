-- Row-level security and grants for the sync schema.
--
-- The anon key is public by design (spec S4), so RLS is the real boundary: every table
-- is forced through a user_id = auth.uid() policy for select/insert/update/delete.
-- `authenticated` gets only the DML the sync RPCs and the device cursor need. `anon`
-- gets no access at all, and the invite table is read-only for its creator.

alter table sync.accounts enable row level security;
alter table sync.accounts force row level security;
alter table sync.invites enable row level security;
alter table sync.invites force row level security;
alter table sync.devices enable row level security;
alter table sync.devices force row level security;
alter table sync.records enable row level security;
alter table sync.records force row level security;
alter table sync.setting_fields enable row level security;
alter table sync.setting_fields force row level security;

-- accounts
create policy accounts_select_own on sync.accounts
  for select to authenticated using (user_id = auth.uid());
create policy accounts_insert_own on sync.accounts
  for insert to authenticated with check (user_id = auth.uid());
create policy accounts_update_own on sync.accounts
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy accounts_delete_own on sync.accounts
  for delete to authenticated using (user_id = auth.uid());

-- invites: a creator can see their own invite bookkeeping. Minting and redeeming go
-- through security-definer functions; no direct insert/update/delete grant.
create policy invites_select_creator on sync.invites
  for select to authenticated using (created_by = auth.uid());
create policy invites_insert_creator on sync.invites
  for insert to authenticated with check (created_by = auth.uid());
create policy invites_update_creator on sync.invites
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy invites_delete_creator on sync.invites
  for delete to authenticated using (created_by = auth.uid());

-- devices
create policy devices_select_own on sync.devices
  for select to authenticated using (user_id = auth.uid());
create policy devices_insert_own on sync.devices
  for insert to authenticated with check (user_id = auth.uid());
create policy devices_update_own on sync.devices
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy devices_delete_own on sync.devices
  for delete to authenticated using (user_id = auth.uid());

-- records
create policy records_select_own on sync.records
  for select to authenticated using (user_id = auth.uid());
create policy records_insert_own on sync.records
  for insert to authenticated with check (user_id = auth.uid());
create policy records_update_own on sync.records
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy records_delete_own on sync.records
  for delete to authenticated using (user_id = auth.uid());

-- setting_fields
create policy setting_fields_select_own on sync.setting_fields
  for select to authenticated using (user_id = auth.uid());
create policy setting_fields_insert_own on sync.setting_fields
  for insert to authenticated with check (user_id = auth.uid());
create policy setting_fields_update_own on sync.setting_fields
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy setting_fields_delete_own on sync.setting_fields
  for delete to authenticated using (user_id = auth.uid());

-- Schema and object grants.
revoke all on schema sync from public;
revoke all on schema sync from anon;
revoke all on schema sync from authenticated;
grant usage on schema sync to authenticated;
grant usage on schema sync to service_role;
-- PostgREST connects as authenticator and introspects exposed schemas as that role.
grant usage on schema sync to authenticator;

revoke all on all tables in schema sync from public;
revoke all on all tables in schema sync from anon;
revoke all on all tables in schema sync from authenticated;

grant select, insert, update, delete on table
  sync.accounts,
  sync.devices,
  sync.records,
  sync.setting_fields
to authenticated;

-- Invite codes are minted by the owner, never by an authenticated client. The creator
-- may read the bookkeeping rows the policies above expose.
grant select on table sync.invites to authenticated;
grant select on table sync.usage to authenticated;

-- The service role runs owner-side scripts and maintenance; it bypasses RLS by design.
grant select, insert, update, delete on all tables in schema sync to service_role;
grant usage, select on all sequences in schema sync to service_role;
