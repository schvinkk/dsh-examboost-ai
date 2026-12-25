-- The initial auth.users-based ExamBoost store was superseded after confirming
-- the main site already has its own ai-auth / llm_users account system.
-- It contained zero rows and was not used by the active Edge Function.
drop function if exists public.eb_import_user_datasets(jsonb, integer);
drop function if exists public.eb_upsert_user_dataset(text, jsonb, integer);
drop table if exists public.eb_user_data;
