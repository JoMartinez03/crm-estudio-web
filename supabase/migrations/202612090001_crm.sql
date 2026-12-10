
begin;

create table public.crm_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.crm_counter (
  singleton boolean primary key default true check (singleton),
  next_id bigint not null check (next_id between 1 and 9007199254740991),
  imported boolean not null default false
);
insert into public.crm_counter(next_id) values (1);

create function public.crm_authorized() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.crm_users where user_id = auth.uid()); $$;

create function public.crm_stage_label(stage text) returns text
language sql immutable set search_path = ''
as $$
  select case stage when 'lead' then 'Identificado' when 'dev' then 'En desarrollo'
    when 'ready' then 'MVP listo' when 'sent' then 'Propuesta enviada'
    when 'negotiation' then 'En negociación' when 'won' then 'Cliente confirmado'
    when 'lost' then 'No concretado' end;
$$;

create function public.crm_valid_fields(fields jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  field text;
begin
  if jsonb_typeof(fields) is distinct from 'object'
    or (fields->>'name') !~ '[^[:space:]]'
    or public.crm_stage_label(fields->>'stage') is null
    or jsonb_typeof(fields->'maintenance') is distinct from 'boolean'
  then return false; end if;
  foreach field in array array['name','sector','city','contact','phone','social','type','url','notes'] loop
    if jsonb_typeof(fields->field) is distinct from 'string'
      or char_length(fields->>field) > (case when field = 'notes' then 10000 else 500 end)
    then return false; end if;
  end loop;
  foreach field in array array['price','paid','monthly'] loop
    if jsonb_typeof(fields->field) is distinct from 'number' then return false; end if;
    if (fields->>field)::numeric < 0 or (fields->>field)::numeric > 1.7976931348623157e308
    then return false; end if;
  end loop;
  foreach field in array array['sent','follow'] loop
    if jsonb_typeof(fields->field) is distinct from 'string' then return false; end if;
    if fields->>field <> '' and (
      fields->>field !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or to_char((fields->>field)::date, 'YYYY-MM-DD') <> fields->>field
    ) then return false; end if;
  end loop;
  return true;
exception when data_exception then return false;
end;
$$;

create table public.crm_clients (
  id bigint primary key check (id between 1 and 9007199254740990),
  fields jsonb not null check (public.crm_valid_fields(fields)),
  history jsonb not null default '[]' check (jsonb_typeof(history) = 'array'),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid default auth.uid(),
  deleted boolean not null default false,
  creation_token uuid unique
);

create table public.crm_changes (
  client_id bigint references public.crm_clients(id),
  version integer,
  action text not null check (action in ('created','updated','deleted','imported')),
  changed_at timestamptz not null,
  changed_by uuid,
  previous_fields jsonb,
  fields jsonb not null,
  primary key (client_id, version)
);

alter table public.crm_users enable row level security;
alter table public.crm_counter enable row level security;
alter table public.crm_clients enable row level security;
alter table public.crm_changes enable row level security;
revoke all on public.crm_users, public.crm_counter, public.crm_clients, public.crm_changes
  from public, anon, authenticated;
grant select on public.crm_clients, public.crm_changes to authenticated;
create policy crm_clients_read on public.crm_clients for select to authenticated using ((select public.crm_authorized()));
create policy crm_changes_read on public.crm_changes for select to authenticated using ((select public.crm_authorized()));

create function public.crm_audit() returns trigger
language plpgsql set search_path = ''
as $$
begin
  insert into public.crm_changes values (
    new.id, new.version,
    case when new.deleted then 'deleted' when tg_op = 'UPDATE' then 'updated'
      when new.creation_token is null then 'imported' else 'created' end,
    new.updated_at, new.updated_by, old.fields, new.fields
  );
  return new;
end;
$$;
create trigger crm_audit after insert or update on public.crm_clients
  for each row execute function public.crm_audit();

create function public.crm_snapshot() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.crm_authorized() then raise exception 'CRM_FORBIDDEN' using errcode = '42501'; end if;
  return jsonb_build_object('version', 1, 'nextId', (select next_id from public.crm_counter),
    'clients', coalesce((select jsonb_agg(
      fields || jsonb_build_object('id', id, 'version', version, 'history', history)
      order by id) from public.crm_clients where not deleted), '[]'::jsonb));
end;
$$;

create function public.crm_write(
  target_id bigint, expected_version integer, payload jsonb, remove_record boolean,
  request_id uuid
) returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  record_before public.crm_clients%rowtype;
  record_id bigint := target_id;
  event_date text := to_char(clock_timestamp() at time zone 'America/Argentina/Buenos_Aires','YYYY-MM-DD');
  state_history jsonb := '[]';
  new_stage text;
  commercial_fields jsonb;
begin
  if not public.crm_authorized() then raise exception 'CRM_FORBIDDEN' using errcode = '42501'; end if;
  if target_id is null then
    if request_id is null or remove_record is distinct from false then raise exception 'CRM_INVALID'; end if;
    perform 1 from public.crm_counter for update;
    select id into record_id from public.crm_clients where creation_token = request_id and created_by = actor;
    if found then return record_id; end if;
    update public.crm_counter set next_id = next_id + 1 returning next_id - 1 into record_id;
  else
    select * into record_before from public.crm_clients where id = target_id for update;
    if not found or record_before.deleted or record_before.version is distinct from expected_version then
      raise exception 'CRM_CONFLICT' using errcode = '40001';
    end if;
    if remove_record then
      update public.crm_clients set deleted = true, version = version + 1,
        updated_at = clock_timestamp(), updated_by = actor where id = record_id;
      return record_id;
    end if;
    state_history := record_before.history;
  end if;

  -- A Kanban move submits only the stage. Form saves submit all editable fields.
  commercial_fields := coalesce(record_before.fields, '{}'::jsonb) || payload;
  if payload is null or jsonb_typeof(payload) <> 'object' or
    payload - array['name','sector','city','contact','phone','social','type','url','notes',
      'stage','maintenance','price','paid','monthly','sent','follow'] <> '{}'::jsonb
  then raise exception 'CRM_INVALID'; end if;
  new_stage := commercial_fields->>'stage';
  if not public.crm_valid_fields(commercial_fields) or
    (payload ? 'url' and commercial_fields->>'url' <> ''
      and commercial_fields->>'url' !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$')
  then raise exception 'CRM_INVALID' using errcode = '22023'; end if;
  if new_stage is distinct from record_before.fields->>'stage' then
    state_history := state_history || jsonb_build_array(
      jsonb_build_object('date', event_date, 'text', public.crm_stage_label(new_stage)));
  end if;
  if new_stage = 'sent' and commercial_fields->>'sent' = '' then
    commercial_fields := jsonb_set(commercial_fields, '{sent}', to_jsonb(event_date));
  end if;
  if target_id is null then
    insert into public.crm_clients(id, fields, history, creation_token)
      values (record_id, commercial_fields, state_history, request_id);
  else
    update public.crm_clients set fields = commercial_fields, history = state_history,
      version = version + 1, updated_at = clock_timestamp(), updated_by = actor where id = record_id;
  end if;
  return record_id;
end;
$$;

create function public.crm_import(backup jsonb) returns integer
language plpgsql set search_path = ''
as $$
declare
  entry jsonb;
  state_history jsonb;
  imported_next bigint;
  max_id bigint := 0;
  client_id bigint;
begin
  perform 1 from public.crm_counter where not imported and next_id = 1 for update;
  if not found or exists (select 1 from public.crm_clients) then
    raise exception 'CRM_IMPORT_REQUIRES_UNUSED_DATABASE';
  end if;
  if backup->'version' is distinct from '1'::jsonb
    or jsonb_typeof(backup->'clients') is distinct from 'array'
    or jsonb_array_length(backup->'clients') > 10000
    or coalesce(backup->>'nextId','') !~ '^[1-9][0-9]*$'
  then raise exception 'CRM_INVALID_BACKUP'; end if;
  imported_next := (backup->>'nextId')::bigint;
  for entry in select value from jsonb_array_elements(backup->'clients') loop
    if coalesce(entry->>'id','') !~ '^[1-9][0-9]*$' then raise exception 'CRM_INVALID_ID'; end if;
    client_id := (entry->>'id')::bigint;
    state_history := entry->'history';
    if jsonb_typeof(state_history) is distinct from 'array' or exists (
      select 1 from jsonb_array_elements(state_history) h
      where jsonb_typeof(h->'date') is distinct from 'string'
        or jsonb_typeof(h->'text') is distinct from 'string'
    ) then raise exception 'CRM_INVALID_HISTORY'; end if;
    insert into public.crm_clients(id, fields, history)
      values (client_id, entry - array['id','history','version'], state_history);
    max_id := greatest(max_id, client_id);
  end loop;
  update public.crm_counter set next_id = greatest(imported_next, max_id + 1), imported = true;
  return jsonb_array_length(backup->'clients');
end;
$$;

revoke execute on function public.crm_authorized(), public.crm_stage_label(text),
  public.crm_valid_fields(jsonb), public.crm_audit(), public.crm_snapshot(),
  public.crm_write(bigint,integer,jsonb,boolean,uuid), public.crm_import(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.crm_authorized(), public.crm_snapshot(),
  public.crm_write(bigint,integer,jsonb,boolean,uuid) to authenticated;

alter publication supabase_realtime add table public.crm_clients;
commit;
