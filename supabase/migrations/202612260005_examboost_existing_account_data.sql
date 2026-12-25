-- Reuse the main site's existing ai-auth account system.
-- The Edge Function validates the user's sk_proxy_* key against ai-auth /auth/me,
-- then uses its server-side service_role credential to access this private table.
create table if not exists public.eb_account_data (
  account_id bigint not null references public.llm_users(id) on delete cascade,
  dataset text not null,
  data jsonb not null,
  schema_version integer not null default 1,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (account_id, dataset),
  constraint eb_account_data_dataset_check check (
    dataset in (
      'stats','mistakes','knowledge','cards','plan','checkin','notes',
      'sources_custom','pan_favorites','questions_custom','questions_ai',
      'exam_log','profile','materials','papers','market_installed',
      'k12_questions','paper_templates','reports'
    )
  )
);
alter table public.eb_account_data enable row level security;
revoke all on table public.eb_account_data from public, anon, authenticated;
grant select, insert, update, delete on table public.eb_account_data to service_role;

create or replace function public.eb_upsert_account_dataset(
  p_account_id bigint,
  p_dataset text,
  p_data jsonb,
  p_schema_version integer default 1
)
returns setof public.eb_account_data
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_account_id is null then
    raise exception 'account_required' using errcode = '22023';
  end if;
  return query
  insert into public.eb_account_data (account_id, dataset, data, schema_version, revision, updated_at)
  values (p_account_id, p_dataset, p_data, p_schema_version, 1, now())
  on conflict (account_id, dataset) do update
    set data = excluded.data,
        schema_version = excluded.schema_version,
        revision = public.eb_account_data.revision + 1,
        updated_at = now()
  returning *;
end;
$$;
revoke all on function public.eb_upsert_account_dataset(bigint,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.eb_upsert_account_dataset(bigint,text,jsonb,integer) to service_role;

create or replace function public.eb_import_account_datasets(
  p_account_id bigint,
  p_datasets jsonb,
  p_schema_version integer default 1
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_dataset text;
  v_data jsonb;
  v_count integer := 0;
begin
  if p_account_id is null then
    raise exception 'account_required' using errcode = '22023';
  end if;
  if p_datasets is null or jsonb_typeof(p_datasets) <> 'object' then
    raise exception 'invalid_dataset_archive' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_datasets)) <> 19 then
    raise exception 'incomplete_dataset_archive' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_datasets) as keys(dataset)
    where dataset not in (
      'stats','mistakes','knowledge','cards','plan','checkin','notes',
      'sources_custom','pan_favorites','questions_custom','questions_ai',
      'exam_log','profile','materials','papers','market_installed',
      'k12_questions','paper_templates','reports'
    )
  ) then
    raise exception 'unknown_dataset_in_archive' using errcode = '22023';
  end if;
  for v_dataset, v_data in select key, value from jsonb_each(p_datasets)
  loop
    insert into public.eb_account_data
      (account_id, dataset, data, schema_version, revision, updated_at)
    values
      (p_account_id, v_dataset, v_data, p_schema_version, 1, now())
    on conflict (account_id, dataset) do update
      set data = excluded.data,
          schema_version = excluded.schema_version,
          revision = public.eb_account_data.revision + 1,
          updated_at = now();
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.eb_import_account_datasets(bigint,jsonb,integer) from public, anon, authenticated;
grant execute on function public.eb_import_account_datasets(bigint,jsonb,integer) to service_role;
