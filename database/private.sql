-- Install once in the new project, in a single transaction. Supply only the
-- hex SHA-256 digest of the server's random token. Keep ww_private unexposed.
create schema ww_private;
revoke all on schema ww_private from public, anon, authenticated, service_role;

create table ww_private.state (
  singleton boolean primary key default true check (singleton),
  token_sha256 bytea not null check (octet_length(token_sha256) = 32),
  document jsonb,
  etag bigint not null default 0 check (etag >= 0),
  tickets jsonb not null default '{}'::jsonb,
  check ((document is null) = (etag = 0))
);
alter table ww_private.state enable row level security;
revoke all on table ww_private.state from public, anon, authenticated, service_role;
insert into ww_private.state (token_sha256)
values (decode('REPLACE_WITH_SHA256_HEX', 'hex'));

-- The definer routines call this before returning data or making changes.
-- They do not trust a user JWT, a public API key, or any caller-supplied ID.
create function ww_private.check_server() returns void
language plpgsql stable security invoker set search_path = ''
as $$
declare
  token text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-wealthwise-store';
begin
  if auth.uid() is not null or nullif(token, '') is null or not exists (
    select 1 from ww_private.state where token_sha256 = sha256(convert_to(token, 'UTF8'))
  ) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
end;
$$;
revoke all on function ww_private.check_server() from public, anon, authenticated, service_role;

create function ww_private.read_store(p_key text, p_list boolean)
returns jsonb language plpgsql stable security definer set search_path = ''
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
  elsif p_list is true and p_key ~ '^limits/[0-9a-f]{32}/$' then
    select jsonb_agg(jsonb_build_object('key', ticket)) into result
      from ww_private.state, lateral jsonb_object_keys(tickets) as keys(ticket)
      where starts_with(ticket, p_key);
    return jsonb_build_object('blobs', coalesce(result, '[]'::jsonb));
  end if;
  raise exception 'Unsupported read' using errcode = '22023';
end;
$$;

create function ww_private.write_store(p_key text, p_data jsonb, p_etag bigint, p_delete boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  next_tag bigint;
begin
  perform ww_private.check_server();
  if p_key = 'workspace' and p_delete is false
     and jsonb_typeof(p_data) = 'object'
     and length(p_data ->> 'owner') > 0
     and jsonb_typeof(p_data -> 'workspace') = 'object'
     and octet_length(p_data::text) <= 6000000 then
    -- The conditional update is the only way to replace the workspace.
    -- A null expected tag means create only. Never change an existing owner.
    update ww_private.state set document = p_data, etag = etag + 1
    where (document is null and p_etag is null)
       or (document is not null and etag = p_etag and document ->> 'owner' = p_data ->> 'owner')
    returning etag into next_tag;
  elsif p_key ~ '^limits/[0-9a-f]{32}/[0-9]{1,10}/[0-9]{1,4}$' and p_etag is null then
    -- Independent one-use tickets do not change the workspace revision.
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

-- Only the standard anonymous Data API role can enter the two wrappers.
-- It has no privileges on the table. Both paths require the server credential.
create function public.ww_store_read(p_key text, p_list boolean)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select ww_private.read_store(p_key, p_list) $$;
create function public.ww_store_write(p_key text, p_data jsonb, p_etag bigint, p_delete boolean)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select ww_private.write_store(p_key, p_data, p_etag, p_delete) $$;

revoke all on function ww_private.read_store(text, boolean),
  ww_private.write_store(text, jsonb, bigint, boolean),
  public.ww_store_read(text, boolean), public.ww_store_write(text, jsonb, bigint, boolean)
  from public, anon, authenticated, service_role;
grant usage on schema ww_private to anon;
grant execute on function ww_private.read_store(text, boolean),
  ww_private.write_store(text, jsonb, bigint, boolean),
  public.ww_store_read(text, boolean), public.ww_store_write(text, jsonb, bigint, boolean)
  to anon;
notify pgrst, 'reload schema';
