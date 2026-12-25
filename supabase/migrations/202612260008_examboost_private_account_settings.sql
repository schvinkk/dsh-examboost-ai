-- Private per-account settings. Provider API keys are never placed in the
-- portable 19-dataset learning backup and are never readable by anon/authenticated.
create table if not exists public.eb_account_settings (
  account_id bigint primary key references public.llm_users(id) on delete cascade,
  llm_config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint eb_account_settings_config_object check (jsonb_typeof(llm_config) = 'object')
);
alter table public.eb_account_settings enable row level security;
revoke all on table public.eb_account_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.eb_account_settings to service_role;
