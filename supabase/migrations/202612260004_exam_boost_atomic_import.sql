-- Import the complete legacy backup into the currently authenticated user's partition.
-- The operation is atomic: one invalid dataset or any write failure rolls back all 19 rows.
create or replace function public.eb_import_user_datasets(
  p_datasets jsonb,
  p_schema_version integer default 1
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_dataset text;
  v_data jsonb;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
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
    insert into public.eb_user_data
      (user_id, dataset, data, schema_version, revision, updated_at)
    values
      (v_user_id, v_dataset, v_data, p_schema_version, 1, now())
    on conflict (user_id, dataset) do update
      set data = excluded.data,
          schema_version = excluded.schema_version,
          revision = public.eb_user_data.revision + 1,
          updated_at = now();
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.eb_import_user_datasets(jsonb, integer) from public, anon;
grant execute on function public.eb_import_user_datasets(jsonb, integer) to authenticated;
