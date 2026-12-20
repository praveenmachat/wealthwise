-- Run once, after private.sql, as a single migration. Keep ww_private out
-- of the exposed Data API schemas. No workspace data or credentials change.
alter function ww_private.read_store(text, boolean) security invoker;
alter function ww_private.write_store(text, jsonb, bigint, boolean) security invoker;

-- This helper only hashes the credential in the current HTTP request.
-- A missing header or a signed-in user JWT cannot match the stored digest.
create function ww_private.request_hash() returns bytea
language sql stable security invoker set search_path = ''
as $$
  select case when current_user = 'anon' and auth.uid() is null then
    sha256(convert_to(nullif(nullif(current_setting('request.headers', true), '')::jsonb
      ->> 'x-wealthwise-store', ''), 'UTF8'))
  end
$$;
revoke all on function ww_private.request_hash() from public, anon, authenticated, service_role;

alter table ww_private.state enable row level security;
create policy server_read on ww_private.state for select to anon
  using (token_sha256 = (select ww_private.request_hash()));
create policy server_update on ww_private.state for update to anon
  using (token_sha256 = (select ww_private.request_hash()))
  with check (token_sha256 = (select ww_private.request_hash()));

-- Let RLS check the digest. Neither RPC needs to read the digest itself.
-- Return an explicit authorization error instead of an empty workspace.
create or replace function ww_private.check_server() returns void
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if current_user <> 'anon' or not row_security_active('ww_private.state'::regclass)
      or not exists (select etag from ww_private.state) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
end;
$$;
revoke all on function ww_private.check_server() from public, anon, authenticated, service_role;
grant execute on function ww_private.request_hash(), ww_private.check_server() to anon;

-- The anonymous Data API role can query and update three columns only
-- when the policies above match. It cannot insert, delete or rotate a key.
revoke all on table ww_private.state from public, anon, authenticated, service_role;
grant select (document, etag, tickets), update (document, etag, tickets)
  on table ww_private.state to anon;

-- Abort the migration if inherited privileges would defeat the boundary.
do $$
begin
  if has_column_privilege('anon', 'ww_private.state', 'token_sha256', 'SELECT,UPDATE,INSERT')
    or has_column_privilege('anon', 'ww_private.state', 'singleton', 'UPDATE,INSERT')
    or has_any_column_privilege('anon', 'ww_private.state', 'INSERT')
    or has_table_privilege('anon', 'ww_private.state', 'DELETE,TRUNCATE')
    or has_any_column_privilege('authenticated', 'ww_private.state', 'SELECT,UPDATE,INSERT')
    or exists (select 1 from pg_roles where rolname = 'anon' and (rolsuper or rolbypassrls))
  then
    raise exception 'Unexpected privileges on private storage';
  end if;
end;
$$;
notify pgrst, 'reload schema';

do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
