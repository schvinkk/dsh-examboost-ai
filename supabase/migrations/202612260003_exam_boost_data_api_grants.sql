-- Explicit Data API privileges for the authenticated role.
-- RLS remains the row-level authorization boundary.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.eb_user_data to authenticated;
grant execute on function public.eb_upsert_user_dataset(text, jsonb, integer) to authenticated;
