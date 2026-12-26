-- Atomic per-dataset writes with monotonic revisions.
create or replace function public.eb_upsert_user_dataset(
  p_dataset text,
  p_data jsonb,
  p_schema_version integer default 1
)
returns setof public.eb_user_data
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  return query
  insert into public.eb_user_data (user_id, dataset, data, schema_version, revision, updated_at)
  values (v_user_id, p_dataset, p_data, p_schema_version, 1, now())
  on conflict (user_id, dataset) do update
    set data = excluded.data,
        schema_version = excluded.schema_version,
        revision = public.eb_user_data.revision + 1,
        updated_at = now()
  returning *;
end;
$$;

revoke all on function public.eb_upsert_user_dataset(text, jsonb, integer) from public, anon;
grant execute on function public.eb_upsert_user_dataset(text, jsonb, integer) to authenticated;
