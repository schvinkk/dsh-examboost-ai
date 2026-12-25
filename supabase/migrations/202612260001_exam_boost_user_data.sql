-- ExamBoost: authenticated, per-user durable data store.
-- Deliberately additive: does not alter the existing shared project's tables.
-- Apply only after Supabase Auth is enabled and the app's auth flow is wired.
create table if not exists public.eb_user_data (
  user_id uuid not null references auth.users(id) on delete cascade,
  dataset text not null,
  data jsonb not null,
  schema_version integer not null default 1,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, dataset),
  constraint eb_user_data_dataset_check check (
    dataset in (
      'stats','mistakes','knowledge','cards','plan','checkin','notes',
      'sources_custom','pan_favorites','questions_custom','questions_ai',
      'exam_log','profile','materials','papers','market_installed',
      'k12_questions','paper_templates','reports'
    )
  )
);

create index if not exists eb_user_data_updated_at_idx
  on public.eb_user_data (user_id, updated_at desc);

alter table public.eb_user_data enable row level security;

drop policy if exists "Users can read their own ExamBoost data" on public.eb_user_data;
create policy "Users can read their own ExamBoost data"
  on public.eb_user_data for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own ExamBoost data" on public.eb_user_data;
create policy "Users can insert their own ExamBoost data"
  on public.eb_user_data for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own ExamBoost data" on public.eb_user_data;
create policy "Users can update their own ExamBoost data"
  on public.eb_user_data for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own ExamBoost data" on public.eb_user_data;
create policy "Users can delete their own ExamBoost data"
  on public.eb_user_data for delete to authenticated
  using (auth.uid() = user_id);

comment on table public.eb_user_data is
  'ExamBoost user-owned learning data. Every row is scoped to auth.uid() by RLS.';
