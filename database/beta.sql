-- Additive beta storage migration. Run after private.sql and guard.sql.
-- Existing owner, singleton workspace, rate-limit tickets, credentials and
-- investment reporting views are deliberately left untouched.
-- Keep ww_private out of the exposed PostgREST/Data API schemas.
--
-- Tenant access is performed only by the trusted Netlify server. Browser
-- requests must never select the tenant key or receive the server credential.
-- The server must derive workspaces/<uuid> from an authenticated, allowlisted
-- session. Database RLS adds the existing independent server-token check.

create table if not exists ww_private.user_workspaces (
  owner_id uuid primary key,
  document jsonb not null,
  etag bigint not null default 1 check (etag >= 1),
  constraint user_workspaces_document_matches_key check ((
      jsonb_typeof(document) = 'object'
      and jsonb_typeof(document -> 'owner') = 'string'
      and document ->> 'owner' = owner_id::text
      and jsonb_typeof(document -> 'workspace') = 'object'
      and octet_length(document::text) <= 6000000
    ) is true)
);

alter table ww_private.user_workspaces enable row level security;

-- The same header digest and role checks enforced by state RLS gate all
-- operations on these rows. No secret/digest column is added to user data.
-- The API role cannot select directly without a valid server credential.
drop policy if exists beta_server_read on ww_private.user_workspaces;
drop policy if exists beta_server_create on ww_private.user_workspaces;
drop policy if exists beta_server_update on ww_private.user_workspaces;
create policy beta_server_read on ww_private.user_workspaces for select to anon
  using ((select exists (select s.etag from ww_private.state s)));
create policy beta_server_create on ww_private.user_workspaces for insert to anon
  with check ((select exists (select s.etag from ww_private.state s)));
create policy beta_server_update on ww_private.user_workspaces for update to anon
  using ((select exists (select s.etag from ww_private.state s)))
  with check ((select exists (select s.etag from ww_private.state s)));

-- RLS is the server-token gate, not the user-identity gate: the authenticated
-- server derives the requested UUID. Signed-in database users get no grants.
-- No DELETE, TRUNCATE, owner_id UPDATE, or direct browser access.
revoke all on table ww_private.user_workspaces from public, anon, authenticated, service_role;
grant select (owner_id, document, etag), insert (owner_id, document, etag),
  update (document, etag) on table ww_private.user_workspaces to anon;

create or replace function ww_private.read_store(p_key text, p_list boolean)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  result jsonb;
begin
  perform ww_private.check_server();
  if p_list is false and p_key = 'workspace' then
    select case when document is null then null
      else jsonb_build_object('data', document, 'etag', etag::text) end
      into strict result from ww_private.state;
    return jsonb_build_object('entry', result);
  elsif p_list is false
    and p_key ~ '^workspaces/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    if not row_security_active('ww_private.user_workspaces'::regclass) then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    select jsonb_build_object('data', document, 'etag', etag::text)
      into result from ww_private.user_workspaces
      where owner_id = split_part(p_key, '/', 2)::uuid;
    return jsonb_build_object('entry', result);
  elsif p_list is true and p_key ~ '^limits/[0-9a-f]{32}/$' then
    select jsonb_agg(jsonb_build_object('key', ticket)) into result
      from ww_private.state, lateral jsonb_object_keys(tickets) as keys(ticket)
      where starts_with(ticket, p_key);
    return jsonb_build_object('blobs', coalesce(result, '[]'::jsonb));
  end if;
  raise exception 'Unsupported read' using errcode = '22023';
end;
$$;

create or replace function ww_private.write_store(p_key text, p_data jsonb, p_etag bigint, p_delete boolean)
returns jsonb language plpgsql volatile security invoker set search_path = ''
as $$
declare
  next_tag bigint;
  tenant_id uuid;
begin
  perform ww_private.check_server();
  if p_key = 'workspace' and p_delete is false
     and jsonb_typeof(p_data) = 'object'
     and length(p_data ->> 'owner') > 0
     and jsonb_typeof(p_data -> 'workspace') = 'object'
     and octet_length(p_data::text) <= 6000000 then
    -- Preserve original owner and compare-and-swap semantics exactly.
    update ww_private.state set document = p_data, etag = etag + 1
    where (document is null and p_etag is null)
       or (document is not null and etag = p_etag and document ->> 'owner' = p_data ->> 'owner')
    returning etag into next_tag;
  elsif p_key ~ '^workspaces/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and p_delete is false
     and jsonb_typeof(p_data) = 'object'
     and jsonb_typeof(p_data -> 'owner') = 'string'
     and p_data ->> 'owner' = split_part(p_key, '/', 2)
     and jsonb_typeof(p_data -> 'workspace') = 'object'
     and octet_length(p_data::text) <= 6000000 then
    if not row_security_active('ww_private.user_workspaces'::regclass) then
      raise exception 'Access denied' using errcode = '42501';
    end if;
    tenant_id := split_part(p_key, '/', 2)::uuid;
    if p_etag is null then
      -- Creation is only allowed when the row does not exist.
      insert into ww_private.user_workspaces (owner_id, document, etag)
        values (tenant_id, p_data, 1)
        on conflict (owner_id) do nothing
        returning etag into next_tag;
    else
      -- A stale writer cannot change either data or owner.
      update ww_private.user_workspaces
        set document = p_data, etag = etag + 1
        where owner_id = tenant_id and etag = p_etag
          and document ->> 'owner' = p_data ->> 'owner'
        returning etag into next_tag;
    end if;
  elsif p_key ~ '^limits/[0-9a-f]{32}/[0-9]{1,10}/[0-9]{1,4}$' and p_etag is null then
    -- Independent one-use tickets retain the legacy behavior.
    if p_delete is true and split_part(p_key, '/', 3)::bigint < floor(extract(epoch from now())/3600) then
      update ww_private.state set tickets = tickets - p_key
      where tickets ? p_key returning etag into next_tag;
    elsif p_delete is false and p_data = 'true'::jsonb then
      update ww_private.state set tickets = tickets || jsonb_build_object(p_key, true)
      where not (tickets ? p_key) returning etag into next_tag;
    end if;
  else
    raise exception 'Unsupported write' using errcode = '22023';
  end if;
  return jsonb_build_object('modified', next_tag is not null, 'etag', next_tag::text);
end;
$$;

-- Existing public wrapper signatures stay the same and remain invoker-only.
revoke all on function ww_private.read_store(text, boolean),
  ww_private.write_store(text, jsonb, bigint, boolean),
  public.ww_store_read(text, boolean), public.ww_store_write(text, jsonb, bigint, boolean)
  from public, anon, authenticated, service_role;
grant execute on function ww_private.read_store(text, boolean),
  ww_private.write_store(text, jsonb, bigint, boolean),
  public.ww_store_read(text, boolean), public.ww_store_write(text, jsonb, bigint, boolean)
  to anon;

-- Abort rather than weaken the security boundary if inherited privileges or
-- missing RLS configuration are discovered.
do $$
begin
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'ww_private' and c.relname = 'user_workspaces'
      and c.relrowsecurity
  )
    or has_column_privilege('anon', 'ww_private.user_workspaces', 'owner_id', 'UPDATE')
    or has_table_privilege('anon', 'ww_private.user_workspaces', 'DELETE,TRUNCATE')
    or has_any_column_privilege('authenticated', 'ww_private.user_workspaces', 'SELECT,UPDATE,INSERT')
    or has_table_privilege('authenticated', 'ww_private.user_workspaces', 'DELETE,TRUNCATE')
    or has_function_privilege('authenticated', 'public.ww_store_read(text,boolean)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.ww_store_write(text,jsonb,bigint,boolean)', 'EXECUTE')
    or exists (select 1 from pg_roles where rolname = 'anon' and (rolsuper or rolbypassrls))
  then
    raise exception 'Unexpected privileges on beta private storage';
  end if;
end;
$$;

notify pgrst, 'reload schema';
