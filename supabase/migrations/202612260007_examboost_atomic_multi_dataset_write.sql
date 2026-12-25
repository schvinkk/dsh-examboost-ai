-- Atomic write for one or more datasets, used by answer recording and other multi-file actions.
create or replace function public.eb_upsert_account_datasets(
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
    raise exception 'invalid_dataset_payload' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_datasets)) < 1 or
     (select count(*) from jsonb_object_keys(p_datasets)) > 19 then
    raise exception 'invalid_dataset_count' using errcode = '22023';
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
    raise exception 'unknown_dataset_in_payload' using errcode = '22023';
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
revoke all on function public.eb_upsert_account_datasets(bigint,jsonb,integer) from public, anon, authenticated;
grant execute on function public.eb_upsert_account_datasets(bigint,jsonb,integer) to service_role;
